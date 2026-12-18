/**
 * 分销入驻、邀请码归因与三级佣金数据库服务（T23）。
 *
 * 铁律 ③：distributors / distributor_bindings / commission_orders / audit_logs
 * 全部经 withTenant(tenantId, ...) 在 app_rw + 强制 RLS 下执行。
 */
import { randomBytes } from "node:crypto"
import { Prisma } from "@prisma/client"
import { prisma, withTenant } from "./client"

export interface DistributorRecord {
  id: string
  tenantId: string
  userId: string | null
  code: string
  level: number
  parentId: string | null
  status: string
  rate: number
  settlementDays: number
  deviceFp: string | null
  payFp: string | null
}

export interface DistributorWithStatsRecord extends DistributorRecord {
  displayName: string
  boundBuyers: number
  frozenPts: number
  settledPts: number
  canceledPts: number
}

export interface CommissionOrderRecord {
  id: string
  tenantId: string
  orderRef: string
  distributorId: string
  level: number
  basePoints: number
  rate: number
  commissionPts: number
  status: string
  reason: string | null
  settleAt: string
  createdAt: string
}

function toDistributorRecord(row: {
  id: string
  tenantId: string
  userId: string | null
  code: string
  level: number
  parentId: string | null
  status: string
  rate: Prisma.Decimal
  settlementDays: number
  deviceFp: string | null
  payFp: string | null
}): DistributorRecord {
  return {
    id: row.id,
    tenantId: row.tenantId,
    userId: row.userId,
    code: row.code,
    level: row.level,
    parentId: row.parentId,
    status: row.status,
    rate: Number(row.rate),
    settlementDays: row.settlementDays,
    deviceFp: row.deviceFp,
    payFp: row.payFp,
  }
}

/** 分销商申请入驻（自动生成唯一短码 DIST-XXXXXXXX） */
export async function applyDistributorRecord(input: {
  tenantId: string
  userId: string
  parentCode?: string | null
  deviceFp?: string | null
  payFp?: string | null
}): Promise<
  | { ok: true; distributor: DistributorRecord }
  | { ok: false; reason: "ALREADY_APPLIED" | "PARENT_NOT_FOUND" }
> {
  return withTenant(input.tenantId, async (db) => {
    const existing = await db.distributor.findFirst({
      where: { tenantId: input.tenantId, userId: input.userId },
      select: { id: true },
    })
    if (existing) return { ok: false as const, reason: "ALREADY_APPLIED" as const }

    let parentId: string | null = null
    let level = 1
    if (input.parentCode) {
      const parent = await db.distributor.findFirst({
        where: { tenantId: input.tenantId, code: input.parentCode, status: "active" },
        select: { id: true, level: true },
      })
      if (!parent) return { ok: false as const, reason: "PARENT_NOT_FOUND" as const }
      parentId = parent.id
      level = Math.min(3, parent.level + 1)
    }

    const code = `DIST-${randomBytes(4).toString("hex").toUpperCase()}`
    const created = await db.distributor.create({
      data: {
        tenantId: input.tenantId,
        userId: input.userId,
        code,
        level,
        parentId,
        status: "pending",
        rate: new Prisma.Decimal("0.1500"),
        settlementDays: 7,
        deviceFp: input.deviceFp ?? null,
        payFp: input.payFp ?? null,
      },
    })

    await db.auditLog.create({
      data: {
        tenantId: input.tenantId,
        userId: input.userId,
        action: "distributor.apply",
        target: created.id,
        detail: { code: created.code, parentId } as Prisma.InputJsonValue,
      },
    })

    return { ok: true as const, distributor: toDistributorRecord(created) }
  })
}

/** 后台审核分销商（active / rejected / suspended，可选调一级费率） */
export async function reviewDistributorRecord(input: {
  tenantId: string
  distributorId: string
  actorUserId: string
  status: "active" | "rejected" | "suspended"
  rate?: number
}): Promise<DistributorRecord | null> {
  return withTenant(input.tenantId, async (db) => {
    const existing = await db.distributor.findFirst({
      where: { id: input.distributorId, tenantId: input.tenantId },
      select: { id: true, status: true },
    })
    if (!existing) return null

    const updated = await db.distributor.update({
      where: { id: existing.id },
      data: {
        status: input.status,
        ...(input.rate !== undefined ? { rate: new Prisma.Decimal(input.rate.toFixed(4)) } : {}),
      },
    })

    await db.auditLog.create({
      data: {
        tenantId: input.tenantId,
        userId: input.actorUserId,
        action: "distributor.review",
        target: updated.id,
        detail: {
          previousStatus: existing.status,
          nextStatus: input.status,
          rate: input.rate,
        } as Prisma.InputJsonValue,
      },
    })

    return toDistributorRecord(updated)
  })
}

/** 查询当前租户分销商列表及归因客户数、冻结/已结/拦截佣金统计 */
export async function listDistributorsWithStats(
  tenantId: string,
): Promise<DistributorWithStatsRecord[]> {
  const { distributors, bindingCounts, commissionAgg } = await withTenant(tenantId, async (db) => {
    const [dists, bindings, commissions] = await Promise.all([
      db.distributor.findMany({
        where: { tenantId },
        orderBy: [{ level: "asc" }, { code: "asc" }],
      }),
      db.distributorBinding.groupBy({
        by: ["distributorId"],
        where: { tenantId },
        _count: { _all: true },
      }),
      db.commissionOrder.groupBy({
        by: ["distributorId", "status"],
        where: { tenantId },
        _sum: { commissionPts: true },
      }),
    ])
    return { distributors: dists, bindingCounts: bindings, commissionAgg: commissions }
  })

  const userIds = distributors.map((d) => d.userId).filter((x): x is string => Boolean(x))
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, nickname: true, email: true, phone: true },
      })
    : []
  const displayMap = new Map(
    users.map((u) => [u.id, u.nickname?.trim() || u.email || u.phone || u.id]),
  )

  const bindMap = new Map(bindingCounts.map((b) => [b.distributorId, b._count._all]))
  const statMap = new Map<string, { frozen: number; settled: number; canceled: number }>()
  for (const row of commissionAgg) {
    const cur = statMap.get(row.distributorId) ?? { frozen: 0, settled: 0, canceled: 0 }
    const pts = row._sum.commissionPts ?? 0
    if (row.status === "frozen") cur.frozen += pts
    else if (row.status === "settled") cur.settled += pts
    else if (row.status === "canceled") cur.canceled += pts
    statMap.set(row.distributorId, cur)
  }

  return distributors.map((d) => {
    const stats = statMap.get(d.id) ?? { frozen: 0, settled: 0, canceled: 0 }
    return {
      ...toDistributorRecord(d),
      displayName: (d.userId ? displayMap.get(d.userId) : null) ?? d.code,
      boundBuyers: bindMap.get(d.id) ?? 0,
      frozenPts: stats.frozen,
      settledPts: stats.settled,
      canceledPts: stats.canceled,
    }
  })
}

/** 买方绑定分销邀请码（30 天归因窗口；自绑不入 binding 表避免违反 DB 触发器，同时返回 selfBind 标识） */
export async function bindBuyerDistributor(input: {
  tenantId: string
  buyerUserId: string
  code: string
  channel?: string | null
  expiresAt: Date
  now?: Date
}): Promise<
  | { ok: true; distributorId: string; code: string; expiresAt: string }
  | { ok: false; reason: "NOT_FOUND" | "SELF_BIND" }
> {
  const now = input.now ?? new Date()
  return withTenant(input.tenantId, async (db) => {
    const dist = await db.distributor.findFirst({
      where: { tenantId: input.tenantId, code: input.code, status: "active" },
      select: { id: true, userId: true, code: true },
    })
    if (!dist) return { ok: false as const, reason: "NOT_FOUND" as const }
    if (dist.userId && dist.userId === input.buyerUserId) {
      return { ok: false as const, reason: "SELF_BIND" as const }
    }

    const binding = await db.distributorBinding.upsert({
      where: {
        tenantId_buyerUserId: { tenantId: input.tenantId, buyerUserId: input.buyerUserId },
      },
      create: {
        tenantId: input.tenantId,
        distributorId: dist.id,
        buyerUserId: input.buyerUserId,
        channel: input.channel ?? null,
        boundAt: now,
        expiresAt: input.expiresAt,
      },
      update: {
        distributorId: dist.id,
        channel: input.channel ?? null,
        boundAt: now,
        expiresAt: input.expiresAt,
      },
    })

    return {
      ok: true as const,
      distributorId: dist.id,
      code: dist.code,
      expiresAt: binding.expiresAt.toISOString(),
    }
  })
}

/** 读取租户内全部分销商节点与指定买家的当前归因关系（供 domain 纯函数计算三级佣金） */
export async function loadAttributionContext(input: {
  tenantId: string
  buyerUserId: string
  directCode?: string | null
}): Promise<{
  binding: {
    distributorId: string
    buyerUserId: string
    boundAt: Date
    expiresAt: Date
  } | null
  directDistributorId: string | null
  distributors: DistributorRecord[]
}> {
  return withTenant(input.tenantId, async (db) => {
    const [binding, dists] = await Promise.all([
      db.distributorBinding.findFirst({
        where: { tenantId: input.tenantId, buyerUserId: input.buyerUserId },
        select: { distributorId: true, buyerUserId: true, boundAt: true, expiresAt: true },
      }),
      db.distributor.findMany({ where: { tenantId: input.tenantId } }),
    ])

    const direct = input.directCode
      ? dists.find((d) => d.code === input.directCode)?.id ?? null
      : null

    return {
      binding: binding ?? null,
      directDistributorId: direct,
      distributors: dists.map(toDistributorRecord),
    }
  })
}

export interface PersistCommissionItemInput {
  orderRef: string
  distributorId: string
  level: number
  basePoints: number
  rate: number
  commissionPts: number
  status: string
  reason: string | null
  settleAt: Date
}

/** 幂等落库三级佣金单（唯一键 [orderRef, distributorId, level] 防重复生成） */
export async function persistCommissionOrders(
  tenantId: string,
  items: readonly PersistCommissionItemInput[],
): Promise<CommissionOrderRecord[]> {
  if (items.length === 0) return []
  return withTenant(tenantId, async (db) => {
    const saved: CommissionOrderRecord[] = []
    for (const item of items) {
      const existing = await db.commissionOrder.findUnique({
        where: {
          orderRef_distributorId_level: {
            orderRef: item.orderRef,
            distributorId: item.distributorId,
            level: item.level,
          },
        },
      })
      const row =
        existing ??
        (await db.commissionOrder.create({
          data: {
            tenantId,
            orderRef: item.orderRef,
            distributorId: item.distributorId,
            level: item.level,
            basePoints: item.basePoints,
            rate: new Prisma.Decimal(item.rate.toFixed(4)),
            commissionPts: item.commissionPts,
            status: item.status,
            reason: item.reason,
            settleAt: item.settleAt,
          },
        }))
      saved.push({
        id: row.id,
        tenantId: row.tenantId,
        orderRef: row.orderRef,
        distributorId: row.distributorId,
        level: row.level,
        basePoints: row.basePoints,
        rate: Number(row.rate),
        commissionPts: row.commissionPts,
        status: row.status,
        reason: row.reason,
        settleAt: row.settleAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
      })
    }
    return saved
  })
}

/** 批量解冻到期（settleAt <= now）的 T+7 佣金单（frozen → settled） */
export async function settleMatureCommissionOrders(
  tenantId: string,
  now: Date = new Date(),
): Promise<{ settledCount: number }> {
  return withTenant(tenantId, async (db) => {
    const { count } = await db.commissionOrder.updateMany({
      where: {
        tenantId,
        status: "frozen",
        settleAt: { lte: now },
      },
      data: { status: "settled" },
    })
    return { settledCount: count }
  })
}

/** 查询当前租户佣金单明细 */
export async function listCommissionOrders(
  tenantId: string,
  filter?: { distributorId?: string; orderRef?: string },
): Promise<CommissionOrderRecord[]> {
  return withTenant(tenantId, async (db) => {
    const rows = await db.commissionOrder.findMany({
      where: {
        tenantId,
        ...(filter?.distributorId ? { distributorId: filter.distributorId } : {}),
        ...(filter?.orderRef ? { orderRef: filter.orderRef } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { level: "asc" }],
      take: 200,
    })
    return rows.map((row) => ({
      id: row.id,
      tenantId: row.tenantId,
      orderRef: row.orderRef,
      distributorId: row.distributorId,
      level: row.level,
      basePoints: row.basePoints,
      rate: Number(row.rate),
      commissionPts: row.commissionPts,
      status: row.status,
      reason: row.reason,
      settleAt: row.settleAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
    }))
  })
}
