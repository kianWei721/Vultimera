/**
 * 租户级月度账单数据库查询（T19）。
 *
 * 硬性约束：
 *   - 全部数字从 credit_ledger 实时复算，不存任何独立汇总表
 *   - 严格通过 withTenant(tenantId, ...) 在 app_rw + 强制 RLS 下读取
 */
import { prisma, withTenant } from "./client"

export interface TenantBillingSnapshot {
  tenantId: string
  tenantName: string
  currentBalance: number
  currentFrozen: number
  openingBalance: number
  members: Array<{
    userId: string
    displayName: string
    role: string
    department: string | null
    pointQuota: number | null
  }>
  ledgerEntries: Array<{
    id: string
    userId: string | null
    kind: string
    delta: number
    balanceAfter: number
    refType: string | null
    refId: string | null
    memo: string | null
    createdAt: Date
  }>
}

/** 查询指定租户在 [periodStart, periodEnd) 内的全部账本流水、期初余额与成员额度配置 */
export async function loadTenantBillingSnapshot(input: {
  tenantId: string
  periodStart: Date
  periodEnd: Date
}): Promise<TenantBillingSnapshot | null> {
  const tenant = await prisma.tenant.findUnique({
    where: { id: input.tenantId },
    select: { id: true, name: true },
  })
  if (!tenant) return null

  const { account, openingSum, members, entries } = await withTenant(input.tenantId, async (db) => {
    const [acc, openingRows, memberRows, ledgerRows] = await Promise.all([
      db.creditAccount.findUnique({
        where: { tenantId: input.tenantId },
        select: { balance: true, frozen: true },
      }),
      db.$queryRaw<{ total: string | bigint | null }[]>`
        SELECT COALESCE(SUM(delta), 0)::bigint AS total
        FROM credit_ledger
        WHERE tenant_id = ${input.tenantId}::uuid
          AND created_at < ${input.periodStart}
      `,
      db.tenantMember.findMany({
        where: { tenantId: input.tenantId },
        orderBy: { joinedAt: "asc" },
        select: { userId: true, role: true, department: true, pointQuota: true },
      }),
      db.creditLedger.findMany({
        where: {
          tenantId: input.tenantId,
          createdAt: { gte: input.periodStart, lt: input.periodEnd },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          userId: true,
          kind: true,
          delta: true,
          balanceAfter: true,
          refType: true,
          refId: true,
          memo: true,
          createdAt: true,
        },
      }),
    ])
    return {
      account: acc,
      openingSum: Number(openingRows[0]?.total ?? 0),
      members: memberRows,
      entries: ledgerRows,
    }
  })

  const userIds = [
    ...new Set([
      ...members.map((m) => m.userId),
      ...entries.map((e) => e.userId).filter((x): x is string => Boolean(x)),
    ]),
  ]
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, nickname: true, email: true, phone: true },
      })
    : []
  const displayMap = new Map(
    users.map((u) => [u.id, u.nickname?.trim() || u.email || u.phone || u.id]),
  )

  return {
    tenantId: tenant.id,
    tenantName: tenant.name,
    currentBalance: Number(account?.balance ?? 0n),
    currentFrozen: Number(account?.frozen ?? 0n),
    openingBalance: openingSum,
    members: members.map((m) => ({
      userId: m.userId,
      displayName: displayMap.get(m.userId) ?? m.userId,
      role: m.role,
      department: m.department,
      pointQuota: m.pointQuota,
    })),
    ledgerEntries: entries.map((e) => ({
      id: e.id.toString(),
      userId: e.userId,
      kind: e.kind,
      delta: Number(e.delta),
      balanceAfter: Number(e.balanceAfter),
      refType: e.refType,
      refId: e.refId,
      memo: e.memo,
      createdAt: e.createdAt,
    })),
  }
}
