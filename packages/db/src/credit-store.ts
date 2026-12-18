/**
 * 积分账户与账本的数据库事务操作（T07）。
 *
 * 铁律 ③：全部走 withTenant(tenantId, ...)，严禁裸 prisma 操作租户表。
 * 铁律 ④：预扣只动 frozen；结算/充值先更新 credit_accounts 再插 credit_ledger，
 *         满足 PostgreSQL 触发器 credit_nonneg 与 ledger_balance_check。
 */
import type { Prisma } from "@prisma/client"
import { prisma, withTenant } from "./client"

export interface CreditBalanceSnapshot {
  balance: bigint
  frozen: bigint
  available: bigint
}

export async function getCreditBalance(tenantId: string): Promise<CreditBalanceSnapshot> {
  return withTenant(tenantId, async (db) => {
    const acc = await db.creditAccount.findUnique({
      where: { tenantId },
      select: { balance: true, frozen: true },
    })
    const balance = acc?.balance ?? 0n
    const frozen = acc?.frozen ?? 0n
    return { balance, frozen, available: balance > frozen ? balance - frozen : 0n }
  })
}

interface CreditBalanceInput {
  tenantId: string
  userId?: string | null
  kind: "recharge" | "grant" | "commission" | "adjust"
  points: number
  idemKey: string
  refType?: string | null
  refId?: string | null
  memo?: string | null
}

/** 在调用者持有的租户事务内幂等入账。 */
export async function creditAccountBalanceInTx(
  db: Prisma.TransactionClient,
  input: CreditBalanceInput,
): Promise<{ duplicate: boolean; balance: bigint; frozen: bigint }> {
  if (!Number.isInteger(input.points) || input.points <= 0) {
    throw new Error("INVALID_PARAM")
  }
  const delta = BigInt(input.points)

  await db.creditAccount.upsert({
    where: { tenantId: input.tenantId },
    update: {},
    create: { tenantId: input.tenantId, balance: 0n, frozen: 0n },
  })

  const rows = await db.$queryRaw<{ balance: bigint; frozen: bigint }[]>`
    SELECT balance, frozen FROM credit_accounts WHERE tenant_id = ${input.tenantId}::uuid FOR UPDATE
  `
  const acc = rows[0]!
  const existing = await db.creditLedger.findUnique({
    where: { idemKey: input.idemKey },
    select: { id: true },
  })
  if (existing) {
    return { duplicate: true, balance: acc.balance, frozen: acc.frozen }
  }

  const nextBalance = acc.balance + delta
  await db.creditAccount.update({
    where: { tenantId: input.tenantId },
    data: { balance: nextBalance },
  })
  await db.creditLedger.create({
    data: {
      tenantId: input.tenantId,
      userId: input.userId ?? null,
      kind: input.kind,
      delta,
      balanceAfter: nextBalance,
      refType: input.refType ?? null,
      refId: input.refId ?? null,
      idemKey: input.idemKey,
      memo: input.memo ?? null,
    },
  })
  return { duplicate: false, balance: nextBalance, frozen: acc.frozen }
}

/** 幂等入账（充值 / 赠送 / 佣金 / 后台正向调账） */
export function creditAccountBalance(input: CreditBalanceInput) {
  return withTenant(input.tenantId, (db) => creditAccountBalanceInTx(db, input))
}

/** 独立幂等结算（防重复回调双扣，M02） */
export async function settleReservedCredits(input: {
  tenantId: string
  userId?: string | null
  taskId: string
  points: number
}): Promise<{ duplicate: boolean; balance: bigint; frozen: bigint }> {
  if (!Number.isInteger(input.points) || input.points < 0) {
    throw new Error("INVALID_PARAM")
  }
  const amount = BigInt(input.points)
  const idemKey = `consume:${input.taskId}`

  return withTenant(input.tenantId, async (db) => {
    const rows = await db.$queryRaw<{ balance: bigint; frozen: bigint }[]>`
      SELECT balance, frozen FROM credit_accounts WHERE tenant_id = ${input.tenantId}::uuid FOR UPDATE
    `
    const acc = rows[0]
    if (!acc) throw new Error("INTERNAL")

    const existing = await db.creditLedger.findUnique({ where: { idemKey }, select: { id: true } })
    if (existing) {
      return { duplicate: true, balance: acc.balance, frozen: acc.frozen }
    }
    if (amount === 0n) {
      return { duplicate: false, balance: acc.balance, frozen: acc.frozen }
    }
    if (acc.frozen < amount || acc.balance < amount) {
      throw new Error("INTERNAL")
    }

    const nextBalance = acc.balance - amount
    const nextFrozen = acc.frozen - amount
    await db.creditAccount.update({
      where: { tenantId: input.tenantId },
      data: { balance: nextBalance, frozen: nextFrozen },
    })
    await db.creditLedger.create({
      data: {
        tenantId: input.tenantId,
        userId: input.userId ?? null,
        kind: "consume",
        delta: -amount,
        balanceAfter: nextBalance,
        refType: "task",
        refId: input.taskId,
        idemKey,
        memo: "settle",
      },
    })

    return { duplicate: false, balance: nextBalance, frozen: nextFrozen }
  })
}

/** 独立幂等退款（失败不扣余额，只解冻 frozen 并留 refund 痕迹，M01） */
export async function refundReservedCredits(input: {
  tenantId: string
  userId?: string | null
  taskId: string
  points: number
  memo?: string
}): Promise<{ duplicate: boolean; balance: bigint; frozen: bigint }> {
  if (!Number.isInteger(input.points) || input.points < 0) {
    throw new Error("INVALID_PARAM")
  }
  const amount = BigInt(input.points)
  const refundKey = `refund:${input.taskId}`
  const consumeKey = `consume:${input.taskId}`

  return withTenant(input.tenantId, async (db) => {
    const rows = await db.$queryRaw<{ balance: bigint; frozen: bigint }[]>`
      SELECT balance, frozen FROM credit_accounts WHERE tenant_id = ${input.tenantId}::uuid FOR UPDATE
    `
    const acc = rows[0]
    if (!acc) throw new Error("INTERNAL")

    const [alreadyRefunded, alreadySettled] = await Promise.all([
      db.creditLedger.findUnique({ where: { idemKey: refundKey }, select: { id: true } }),
      db.creditLedger.findUnique({ where: { idemKey: consumeKey }, select: { id: true } }),
    ])
    if (alreadyRefunded || alreadySettled) {
      return { duplicate: true, balance: acc.balance, frozen: acc.frozen }
    }
    if (amount === 0n) {
      return { duplicate: false, balance: acc.balance, frozen: acc.frozen }
    }
    if (acc.frozen < amount) {
      throw new Error("INTERNAL")
    }

    const nextFrozen = acc.frozen - amount
    await db.creditAccount.update({
      where: { tenantId: input.tenantId },
      data: { frozen: nextFrozen },
    })
    await db.creditLedger.create({
      data: {
        tenantId: input.tenantId,
        userId: input.userId ?? null,
        kind: "refund",
        delta: 0n,
        balanceAfter: acc.balance,
        refType: "task",
        refId: input.taskId,
        idemKey: refundKey,
        memo: input.memo ?? "release",
      },
    })

    return { duplicate: false, balance: acc.balance, frozen: nextFrozen }
  })
}

/** 账本一致性硬核验：SELECT SUM(delta) FROM credit_ledger === SELECT balance FROM credit_accounts（M05） */
export async function verifyTenantLedgerConsistency(tenantId: string): Promise<{
  consistent: boolean
  ledgerSum: bigint
  accountBalance: bigint
  accountFrozen: bigint
}> {
  return withTenant(tenantId, async (db) => {
    const [acc, sumRows] = await Promise.all([
      db.creditAccount.findUnique({ where: { tenantId }, select: { balance: true, frozen: true } }),
      db.$queryRaw<{ total: string | bigint | null }[]>`
        SELECT COALESCE(SUM(delta), 0)::bigint AS total FROM credit_ledger WHERE tenant_id = ${tenantId}::uuid
      `,
    ])
    const accountBalance = acc?.balance ?? 0n
    const accountFrozen = acc?.frozen ?? 0n
    const rawTotal = sumRows[0]?.total ?? 0n
    const ledgerSum = typeof rawTotal === "bigint" ? rawTotal : BigInt(rawTotal)
    return {
      consistent: ledgerSum === accountBalance,
      ledgerSum,
      accountBalance,
      accountFrozen,
    }
  })
}

/** 查询账号总览数据（供 GET /api/account/overview 使用） */
export async function getAccountOverviewRecord(tenantId: string, userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      phone: true,
      nickname: true,
      role: true,
      status: true,
      permanentAccess: true,
      accessCardPurchased: true,
      membershipPlanId: true,
      createdAt: true,
      lastLoginAt: true,
    },
  })
  if (!user) return null

  const tenantData = await withTenant(tenantId, async (db) => {
    const [account, ledgers, rechargeOrders, paidRecharge] = await Promise.all([
      db.creditAccount.findUnique({ where: { tenantId }, select: { balance: true, frozen: true } }),
      db.creditLedger.findMany({
        where: { tenantId },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: {
          id: true,
          kind: true,
          delta: true,
          balanceAfter: true,
          refType: true,
          refId: true,
          memo: true,
          createdAt: true,
        },
      }),
      db.rechargeOrder.findMany({
        where: { tenantId, userId },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: {
          id: true,
          amountCny: true,
          points: true,
          bonusPoints: true,
          provider: true,
          status: true,
          outTradeNo: true,
          paidAt: true,
          createdAt: true,
        },
      }),
      db.rechargeOrder.aggregate({
        where: { tenantId, userId, status: "paid" },
        _sum: { amountCny: true },
      }),
    ])
    return { account, ledgers, rechargeOrders, paidRecharge }
  })

  const balance = tenantData.account?.balance ?? 0n
  const frozen = tenantData.account?.frozen ?? 0n
  const available = balance > frozen ? balance - frozen : 0n
  const totalRechargeCny = tenantData.paidRecharge._sum.amountCny ?? 0

  return {
    user,
    balance,
    frozen,
    availablePoints: Number(available),
    totalRechargeCny,
    ledgers: tenantData.ledgers,
    rechargeOrders: tenantData.rechargeOrders,
  }
}
