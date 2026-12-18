/**
 * 管理后台数据库服务（T16）：客户分页/启停/权限/账本调分、模型线路定价、公告版本管理与运营总览。
 *
 * 铁律 ③ ④：
 *   - 调整用户积分严格走 withTenant(targetTenantId, ...) + FOR UPDATE 行锁 + 写 credit_ledger(kind="adjust")，
 *     满足 DB 触发器 ledger_balance_check（SUM(delta) === balance）。
 *   - 写 audit_logs 经 withTenant(adminTenantId, ...)。
 */
import { randomUUID } from "node:crypto"
import { Prisma } from "@prisma/client"
import { ensurePersonalWorkspace } from "./auth-store"
import { prisma, withTenant } from "./client"

export interface AdminUserItemRecord {
  id: string
  email: string | null
  phone: string | null
  nickname: string | null
  role: string
  status: string
  permanentAccess: boolean
  accessCardPurchased: boolean
  membershipPlanId: string
  pointsBalance: number
  pointsFrozen: number
  createdAt: string
  lastLoginAt: string | null
}

export interface AdminModelRouteRecord {
  id: string
  providerId: string
  modelId: string
  label: string
  pricePoints: number
  priceOverride: Record<"1K" | "2K" | "4K", number>
  enabled: boolean
}

export interface AdminAnnouncementRecord {
  id: string
  version: number
  title: string
  content: string
  active: boolean
  createdBy: string | null
  createdAt: string
}

const DEFAULT_ROUTES_SEED = [
  {
    id: "reasoning-special-main",
    providerId: "relay",
    modelId: "gpt-image-2",
    label: "推理模型(特价)",
    pricePoints: 12,
    costPerImage: "0.3500",
    priceOverride: { "1K": 12, "2K": 12, "4K": 12 },
    capabilities: { t2i: true, imageEdit: true, maxRef: 4 },
  },
  {
    id: "reasoning-pro-main",
    providerId: "relay",
    modelId: "gpt-image-2-full",
    label: "推理模型Pro",
    pricePoints: 15,
    costPerImage: "0.4500",
    priceOverride: { "1K": 15, "2K": 15, "4K": 30 },
    capabilities: { t2i: true, imageEdit: true, maxRef: 4 },
  },
  {
    id: "beauty-main",
    providerId: "relay",
    modelId: "gemini-nano-banana-2",
    label: "影像模型",
    pricePoints: 16,
    costPerImage: "0.5500",
    priceOverride: { "1K": 16, "2K": 16, "4K": 22 },
    capabilities: { t2i: true, imageEdit: true, maxRef: 6 },
  },
  {
    id: "beauty-pro-main",
    providerId: "relay",
    modelId: "gemini-nano-banana-2-low",
    label: "影像模型Pro",
    pricePoints: 16,
    costPerImage: "0.6500",
    priceOverride: { "1K": 16, "2K": 16, "4K": 30 },
    capabilities: { t2i: true, imageEdit: true, maxRef: 6 },
  },
] as const

/** 若 model_routes 为空则幂等灌入 PRD §1.2 四条默认线路，确保后台改价与前台查价共用真源 */
export async function ensureDefaultModelRoutes(): Promise<void> {
  const count = await prisma.modelRoute.count()
  if (count > 0) return

  await prisma.modelProvider.upsert({
    where: { id: "relay" },
    create: {
      id: "relay",
      label: "默认中转线路",
      kind: "relay",
      baseUrl: process.env.RELAY_BASE ?? "https://relay.invalid/v1",
      authType: "bearer",
      enabled: true,
      healthScore: 100,
    },
    update: {},
  })

  for (const r of DEFAULT_ROUTES_SEED) {
    await prisma.modelRoute.upsert({
      where: { id: r.id },
      create: {
        id: r.id,
        providerId: r.providerId,
        modelId: r.modelId,
        label: r.label,
        pricePoints: r.pricePoints,
        costPerImage: new Prisma.Decimal(r.costPerImage),
        priceOverride: r.priceOverride,
        capabilities: r.capabilities,
        enabled: true,
      },
      update: {},
    })
  }
}

/** 后台分页查询客户列表及各用户积分池余额 */
export async function listAdminUsersPage(params: {
  page: number
  pageSize: number
  search?: string
  status?: "active" | "disabled"
}): Promise<{ items: AdminUserItemRecord[]; total: number; page: number; pageSize: number }> {
  const q = params.search?.trim()
  const where: Prisma.UserWhereInput = {
    ...(params.status ? { status: params.status } : {}),
    ...(q
      ? {
          OR: [
            { email: { contains: q, mode: "insensitive" } },
            { phone: { contains: q, mode: "insensitive" } },
            { nickname: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  }

  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (params.page - 1) * params.pageSize,
      take: params.pageSize,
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
    }),
  ])

  const items: AdminUserItemRecord[] = []
  for (const u of users) {
    const ws = await ensurePersonalWorkspace(u.id, u.nickname)
    const acc = await withTenant(ws.tenantId, (db) =>
      db.creditAccount.findUnique({ where: { tenantId: ws.tenantId }, select: { balance: true, frozen: true } }),
    )
    items.push({
      id: u.id,
      email: u.email,
      phone: u.phone,
      nickname: u.nickname,
      role: u.role,
      status: u.status,
      permanentAccess: u.permanentAccess,
      accessCardPurchased: u.accessCardPurchased,
      membershipPlanId: u.membershipPlanId,
      pointsBalance: Number(acc?.balance ?? 0n),
      pointsFrozen: Number(acc?.frozen ?? 0n),
      createdAt: u.createdAt.toISOString(),
      lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    })
  }

  return { items, total, page: params.page, pageSize: params.pageSize }
}

/** 后台更新用户状态/使用权限，并可选执行账本级积分调整 */
export async function updateAdminUser(params: {
  adminUserId: string
  adminTenantId: string
  targetUserId: string
  status?: "active" | "disabled"
  permanentAccess?: boolean
  accessCardPurchased?: boolean
  membershipPlanId?: string
  pointsDelta?: number
  adjustMemo?: string
}): Promise<
  | { ok: true; user: AdminUserItemRecord }
  | { ok: false; reason: "USER_NOT_FOUND" | "INSUFFICIENT_BALANCE" }
> {
  const existing = await prisma.user.findUnique({
    where: { id: params.targetUserId },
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
  if (!existing) return { ok: false, reason: "USER_NOT_FOUND" }

  const ws = await ensurePersonalWorkspace(existing.id, existing.nickname)

  // 1. 若含积分调整，先在目标租户事务内行锁校验并写 adjust 账本（铁律 ④）
  if (params.pointsDelta && params.pointsDelta !== 0) {
    const delta = BigInt(params.pointsDelta)
    const adjusted = await withTenant(ws.tenantId, async (db) => {
      const rows = await db.$queryRaw<{ balance: bigint; frozen: bigint }[]>`
        SELECT balance, frozen FROM credit_accounts WHERE tenant_id = ${ws.tenantId}::uuid FOR UPDATE
      `
      const acc = rows[0]
      if (!acc) return false
      const nextBalance = acc.balance + delta
      if (nextBalance < 0n || nextBalance < acc.frozen) return false

      await db.creditAccount.update({
        where: { tenantId: ws.tenantId },
        data: { balance: nextBalance },
      })
      await db.creditLedger.create({
        data: {
          tenantId: ws.tenantId,
          userId: existing.id,
          kind: "adjust",
          delta,
          balanceAfter: nextBalance,
          refType: "admin_adjust",
          refId: params.adminUserId,
          idemKey: `adjust:${randomUUID()}`,
          memo: params.adjustMemo ?? "admin_adjust",
        },
      })
      return true
    })
    if (!adjusted) return { ok: false, reason: "INSUFFICIENT_BALANCE" }
  }

  // 2. 更新用户元数据；若停用账号则立即注销全部活跃会话
  const updated = await prisma.user.update({
    where: { id: existing.id },
    data: {
      ...(params.status !== undefined ? { status: params.status } : {}),
      ...(params.permanentAccess !== undefined ? { permanentAccess: params.permanentAccess } : {}),
      ...(params.accessCardPurchased !== undefined
        ? { accessCardPurchased: params.accessCardPurchased }
        : {}),
      ...(params.membershipPlanId !== undefined ? { membershipPlanId: params.membershipPlanId } : {}),
    },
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

  if (params.status === "disabled") {
    await prisma.session.updateMany({
      where: { userId: existing.id, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: "logged_out" },
    })
  }

  const acc = await withTenant(ws.tenantId, (db) =>
    db.creditAccount.findUnique({ where: { tenantId: ws.tenantId }, select: { balance: true, frozen: true } }),
  )

  await withTenant(params.adminTenantId, (db) =>
    db.auditLog.create({
      data: {
        tenantId: params.adminTenantId,
        userId: params.adminUserId,
        action: "admin.user.update",
        target: existing.id,
        detail: {
          status: params.status,
          permanentAccess: params.permanentAccess,
          pointsDelta: params.pointsDelta,
          adjustMemo: params.adjustMemo,
        } as Prisma.InputJsonValue,
      },
    }),
  )

  return {
    ok: true,
    user: {
      id: updated.id,
      email: updated.email,
      phone: updated.phone,
      nickname: updated.nickname,
      role: updated.role,
      status: updated.status,
      permanentAccess: updated.permanentAccess,
      accessCardPurchased: updated.accessCardPurchased,
      membershipPlanId: updated.membershipPlanId,
      pointsBalance: Number(acc?.balance ?? 0n),
      pointsFrozen: Number(acc?.frozen ?? 0n),
      createdAt: updated.createdAt.toISOString(),
      lastLoginAt: updated.lastLoginAt?.toISOString() ?? null,
    },
  }
}

function normalizePriceOverride(raw: unknown, fallback: number): Record<"1K" | "2K" | "4K", number> {
  const obj = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {}
  const pick = (k: "1K" | "2K" | "4K") =>
    typeof obj[k] === "number" && Number.isFinite(obj[k]) ? (obj[k] as number) : fallback
  return { "1K": pick("1K"), "2K": pick("2K"), "4K": pick("4K") }
}

/** 查询全部模型线路定价（若空表先自动灌默认四条线路） */
export async function listAdminModelRoutes(): Promise<AdminModelRouteRecord[]> {
  await ensureDefaultModelRoutes()
  const rows = await prisma.modelRoute.findMany({
    orderBy: { id: "asc" },
    select: {
      id: true,
      providerId: true,
      modelId: true,
      label: true,
      pricePoints: true,
      priceOverride: true,
      enabled: true,
    },
  })
  return rows.map((r) => ({
    id: r.id,
    providerId: r.providerId,
    modelId: r.modelId,
    label: r.label,
    pricePoints: r.pricePoints,
    priceOverride: normalizePriceOverride(r.priceOverride, r.pricePoints),
    enabled: r.enabled,
  }))
}

/** 后台更新模型线路定价，立即对下一次前台生成生效 */
export async function updateAdminModelRoute(params: {
  adminUserId: string
  adminTenantId: string
  routeId: string
  pricePoints: number
  priceOverride: Record<"1K" | "2K" | "4K", number>
  enabled?: boolean
}): Promise<AdminModelRouteRecord | null> {
  await ensureDefaultModelRoutes()
  const existing = await prisma.modelRoute.findUnique({
    where: { id: params.routeId },
    select: { id: true },
  })
  if (!existing) return null

  const updated = await prisma.modelRoute.update({
    where: { id: params.routeId },
    data: {
      pricePoints: params.pricePoints,
      priceOverride: params.priceOverride as Prisma.InputJsonValue,
      ...(params.enabled !== undefined ? { enabled: params.enabled } : {}),
    },
    select: {
      id: true,
      providerId: true,
      modelId: true,
      label: true,
      pricePoints: true,
      priceOverride: true,
      enabled: true,
    },
  })

  await withTenant(params.adminTenantId, (db) =>
    db.auditLog.create({
      data: {
        tenantId: params.adminTenantId,
        userId: params.adminUserId,
        action: "admin.route.pricing",
        target: params.routeId,
        detail: {
          pricePoints: params.pricePoints,
          priceOverride: params.priceOverride,
          enabled: params.enabled,
        } as Prisma.InputJsonValue,
      },
    }),
  )

  return {
    id: updated.id,
    providerId: updated.providerId,
    modelId: updated.modelId,
    label: updated.label,
    pricePoints: updated.pricePoints,
    priceOverride: normalizePriceOverride(updated.priceOverride, updated.pricePoints),
    enabled: updated.enabled,
  }
}

export async function listAnnouncements(limit = 20): Promise<AdminAnnouncementRecord[]> {
  const rows = await prisma.announcement.findMany({
    orderBy: { version: "desc" },
    take: limit,
  })
  return rows.map((r) => ({
    id: r.id,
    version: r.version,
    title: r.title,
    content: r.content,
    active: r.active,
    createdBy: r.createdBy,
    createdAt: r.createdAt.toISOString(),
  }))
}

export async function createAnnouncement(params: {
  adminUserId: string
  adminTenantId: string
  title: string
  content: string
  active: boolean
}): Promise<AdminAnnouncementRecord> {
  const created = await prisma.$transaction(async (tx) => {
    const latest = await tx.announcement.findFirst({
      orderBy: { version: "desc" },
      select: { version: true },
    })
    const nextVersion = (latest?.version ?? 0) + 1
    if (params.active) {
      await tx.announcement.updateMany({ where: { active: true }, data: { active: false } })
    }
    return tx.announcement.create({
      data: {
        version: nextVersion,
        title: params.title,
        content: params.content,
        active: params.active,
        createdBy: params.adminUserId,
      },
    })
  })

  await withTenant(params.adminTenantId, (db) =>
    db.auditLog.create({
      data: {
        tenantId: params.adminTenantId,
        userId: params.adminUserId,
        action: "admin.announcement.create",
        target: `v${created.version}`,
        detail: { title: created.title, active: created.active } as Prisma.InputJsonValue,
      },
    }),
  )

  return {
    id: created.id,
    version: created.version,
    title: created.title,
    content: created.content,
    active: created.active,
    createdBy: created.createdBy,
    createdAt: created.createdAt.toISOString(),
  }
}

export async function getAdminOverviewStats() {
  const [totalUsers, activeUsers, publishedWorkflows, totalTasks, paidSum] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { status: "active" } }),
    prisma.workflow.count({ where: { tenantId: null, status: "published" } }),
    prisma.task.count(),
    prisma.rechargeOrder.aggregate({
      where: { status: "paid" },
      _sum: { amountCny: true },
    }),
  ])

  return {
    totalUsers,
    activeUsers,
    publishedWorkflows,
    totalTasks,
    totalRechargeCny: paidSum._sum.amountCny ?? 0,
  }
}
