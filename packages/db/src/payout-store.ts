/**
 * 分销提现数据库事务服务（T24）。
 *
 * 铁律 ③：payouts / distributors / commission_orders / audit_logs
 * 严格经 withTenant(tenantId, ...) 在 app_rw + 强制 RLS 下执行，
 * 申请提现时对 distributors 行加 FOR UPDATE 锁，保证「已结算 - 已提现 - 审批中 ≥ 0」绝不超提。
 */
import { Prisma } from "@prisma/client"
import { prisma, withTenant } from "./client"

export interface PayoutItemRecord {
  id: string
  tenantId: string
  distributorId: string
  distributorCode: string
  displayName: string
  points: number
  cny: number
  status: string
  reviewedBy: string | null
  reviewedAt: string | null
  paidAt: string | null
  createdAt: string
}

/** 查询当前租户的提现单列表（可选按 distributorId 过滤） */
export async function listPayoutRecords(
  tenantId: string,
  filter?: { distributorId?: string },
): Promise<PayoutItemRecord[]> {
  const { payouts, distributors } = await withTenant(tenantId, async (db) => {
    const [pRows, dRows] = await Promise.all([
      db.payout.findMany({
        where: {
          tenantId,
          ...(filter?.distributorId ? { distributorId: filter.distributorId } : {}),
        },
        orderBy: [{ createdAt: "desc" }],
        take: 200,
      }),
      db.distributor.findMany({
        where: { tenantId },
        select: { id: true, userId: true, code: true },
      }),
    ])
    return { payouts: pRows, distributors: dRows }
  })

  const distMap = new Map(distributors.map((d) => [d.id, d]))
  const userIds = distributors.map((d) => d.userId).filter((x): x is string => Boolean(x))
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, nickname: true, email: true, phone: true },
      })
    : []
  const userMap = new Map(
    users.map((u) => [u.id, u.nickname?.trim() || u.email || u.phone || u.id]),
  )

  return payouts.map((p) => {
    const d = distMap.get(p.distributorId)
    const displayName = (d?.userId ? userMap.get(d.userId) : null) ?? d?.code ?? p.distributorId
    return {
      id: p.id,
      tenantId: p.tenantId,
      distributorId: p.distributorId,
      distributorCode: d?.code ?? "",
      displayName,
      points: p.points,
      cny: Number(p.cny),
      status: p.status,
      reviewedBy: p.reviewedBy,
      reviewedAt: p.reviewedAt?.toISOString() ?? null,
      paidAt: p.paidAt?.toISOString() ?? null,
      createdAt: p.createdAt.toISOString(),
    }
  })
}

export type RequestPayoutOutcome =
  | { ok: true; payout: PayoutItemRecord; withdrawableAfter: number }
  | { ok: false; reason: "NOT_DISTRIBUTOR" | "NOT_ACTIVE" | "INSUFFICIENT_SETTLED"; withdrawablePoints?: number }

/**
 * 原子申请提现（单事务行锁 distributors + 解冻已到 T+7 佣金 + 校验余额非负 + 落库 payouts）。
 */
export async function requestDistributorPayoutAtomic(input: {
  tenantId: string
  userId: string
  points: number
  cny: number
  now?: Date
}): Promise<RequestPayoutOutcome> {
  const now = input.now ?? new Date()
  return withTenant(input.tenantId, async (db) => {
    const locked = await db.$queryRaw<
      { id: string; code: string; status: string }[]
    >`
      SELECT id, code, status FROM distributors
      WHERE tenant_id = ${input.tenantId}::uuid AND user_id = ${input.userId}::uuid
      FOR UPDATE
    `
    const dist = locked[0]
    if (!dist) return { ok: false as const, reason: "NOT_DISTRIBUTOR" as const }
    if (dist.status !== "active") return { ok: false as const, reason: "NOT_ACTIVE" as const }

    // 顺手解冻本分销商已过 T+7（settleAt <= now）的冻结佣金
    await db.commissionOrder.updateMany({
      where: {
        tenantId: input.tenantId,
        distributorId: dist.id,
        status: "frozen",
        settleAt: { lte: now },
      },
      data: { status: "settled" },
    })

    const [settledAgg, usedPayoutAgg] = await Promise.all([
      db.commissionOrder.aggregate({
        where: { tenantId: input.tenantId, distributorId: dist.id, status: "settled" },
        _sum: { commissionPts: true },
      }),
      db.payout.aggregate({
        where: {
          tenantId: input.tenantId,
          distributorId: dist.id,
          status: { in: ["requested", "approved", "paid"] },
        },
        _sum: { points: true },
      }),
    ])

    const settledPts = settledAgg._sum.commissionPts ?? 0
    const usedPts = usedPayoutAgg._sum.points ?? 0
    const withdrawable = Math.max(0, settledPts - usedPts)
    if (withdrawable < input.points) {
      return {
        ok: false as const,
        reason: "INSUFFICIENT_SETTLED" as const,
        withdrawablePoints: withdrawable,
      }
    }

    const created = await db.payout.create({
      data: {
        tenantId: input.tenantId,
        distributorId: dist.id,
        points: input.points,
        cny: new Prisma.Decimal(input.cny.toFixed(2)),
        status: "requested",
      },
    })

    await db.auditLog.create({
      data: {
        tenantId: input.tenantId,
        userId: input.userId,
        action: "payout.request",
        target: created.id,
        detail: { distributorId: dist.id, points: input.points, cny: input.cny } as Prisma.InputJsonValue,
      },
    })

    return {
      ok: true as const,
      withdrawableAfter: withdrawable - input.points,
      payout: {
        id: created.id,
        tenantId: created.tenantId,
        distributorId: created.distributorId,
        distributorCode: dist.code,
        displayName: dist.code,
        points: created.points,
        cny: Number(created.cny),
        status: created.status,
        reviewedBy: created.reviewedBy,
        reviewedAt: null,
        paidAt: null,
        createdAt: created.createdAt.toISOString(),
      },
    }
  })
}

/** 原子推进提现单状态（approve / reject / pay），带 FOR UPDATE 行锁与领域层状态校验 */
export async function transitionPayoutStatusAtomic(input: {
  tenantId: string
  payoutId: string
  actorUserId: string
  computeNextStatus: (currentStatus: string) => "approved" | "rejected" | "paid"
  now?: Date
}): Promise<
  | { ok: true; payout: { id: string; status: string; points: number; cny: number; reviewedAt: string | null; paidAt: string | null } }
  | { ok: false; reason: "NOT_FOUND" }
> {
  const now = input.now ?? new Date()
  return withTenant(input.tenantId, async (db) => {
    const locked = await db.$queryRaw<{ id: string; status: string }[]>`
      SELECT id, status FROM payouts
      WHERE id = ${input.payoutId}::uuid AND tenant_id = ${input.tenantId}::uuid
      FOR UPDATE
    `
    const row = locked[0]
    if (!row) return { ok: false as const, reason: "NOT_FOUND" as const }

    const nextStatus = input.computeNextStatus(row.status)
    const updated = await db.payout.update({
      where: { id: row.id },
      data: {
        status: nextStatus,
        ...(nextStatus === "approved" || nextStatus === "rejected"
          ? { reviewedBy: input.actorUserId, reviewedAt: now }
          : {}),
        ...(nextStatus === "paid" ? { paidAt: now } : {}),
      },
    })

    await db.auditLog.create({
      data: {
        tenantId: input.tenantId,
        userId: input.actorUserId,
        action: `payout.${nextStatus}`,
        target: updated.id,
        detail: { previousStatus: row.status, nextStatus } as Prisma.InputJsonValue,
      },
    })

    return {
      ok: true as const,
      payout: {
        id: updated.id,
        status: updated.status,
        points: updated.points,
        cny: Number(updated.cny),
        reviewedAt: updated.reviewedAt?.toISOString() ?? null,
        paidAt: updated.paidAt?.toISOString() ?? null,
      },
    }
  })
}
