/**
 * 组织成员、RBAC 五角色、团队邀请码与成员月度额度数据库服务（T18）。
 *
 * 铁律 ③：所有租户表（tenant_members / tenant_invites / credit_ledger / tasks / audit_logs）
 * 严格经 withTenant(tenantId, ...) 在 app_rw + 强制 RLS 下执行。
 */
import { randomBytes } from "node:crypto"
import { Prisma, type PrismaClient } from "@prisma/client"
import { prisma, withTenant } from "./client"

type TenantTxClient = Omit<
  PrismaClient,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends"
>

export interface OrgSummaryRecord {
  id: string
  slug: string
  name: string
  plan: string
  seatLimit: number
}

export interface OrgMemberWithUsageRecord {
  tenantId: string
  userId: string
  email: string | null
  phone: string | null
  nickname: string | null
  role: string
  department: string | null
  pointQuota: number | null
  monthlyUsedPoints: number
  joinedAt: string
}

export interface OrgInviteRecord {
  id: string
  tenantId: string
  code: string
  role: string
  maxUses: number
  usedCount: number
  expiresAt: string | null
  createdBy: string | null
  createdAt: string
}

function currentUtcMonthStart(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0))
}

/**
 * 在已有 withTenant 事务内检查并锁定成员月度积分额度（T18）。
 * 若成员未设额度（point_quota IS NULL）恒返 true；若本月已耗+进行中预扣+本次所需 > point_quota 返回 false（上层返 402）。
 */
export async function checkMemberMonthlyQuotaInTx(
  db: TenantTxClient,
  tenantId: string,
  userId: string,
  pointsRequired: number,
  now: Date = new Date(),
): Promise<boolean> {
  if (pointsRequired <= 0) return true

  const memberRows = await db.$queryRaw<{ point_quota: number | null }[]>`
    SELECT point_quota FROM tenant_members
    WHERE tenant_id = ${tenantId}::uuid AND user_id = ${userId}::uuid
    FOR UPDATE
  `
  const member = memberRows[0]
  if (!member || member.point_quota === null) return true

  const monthStart = currentUtcMonthStart(now)
  const [settledRows, reservedRows] = await Promise.all([
    db.$queryRaw<{ used: string | bigint | null }[]>`
      SELECT COALESCE(SUM(-delta), 0)::bigint AS used
      FROM credit_ledger
      WHERE tenant_id = ${tenantId}::uuid
        AND user_id = ${userId}::uuid
        AND kind = 'consume'
        AND created_at >= ${monthStart}
    `,
    db.$queryRaw<{ reserved: string | bigint | null }[]>`
      SELECT COALESCE(SUM(points_reserved), 0)::bigint AS reserved
      FROM tasks
      WHERE tenant_id = ${tenantId}::uuid
        AND user_id = ${userId}::uuid
        AND status NOT IN ('finished', 'failed', 'timeout')
        AND created_at >= ${monthStart}
    `,
  ])

  const settled = BigInt(settledRows[0]?.used ?? 0)
  const reserved = BigInt(reservedRows[0]?.reserved ?? 0)
  const quota = BigInt(member.point_quota)
  return settled + reserved + BigInt(pointsRequired) <= quota
}

/** 列出当前机构概况、全部成员及每位成员本月已用积分 */
export async function listOrgMembersWithUsage(tenantId: string): Promise<{
  tenant: OrgSummaryRecord | null
  members: OrgMemberWithUsageRecord[]
}> {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, slug: true, name: true, plan: true, seatLimit: true },
  })
  if (!tenant) return { tenant: null, members: [] }

  const monthStart = currentUtcMonthStart()
  const { memberRows, settledByUser, reservedByUser } = await withTenant(tenantId, async (db) => {
    const [members, settled, reserved] = await Promise.all([
      db.tenantMember.findMany({
        where: { tenantId },
        orderBy: [{ joinedAt: "asc" }],
        select: {
          tenantId: true,
          userId: true,
          role: true,
          department: true,
          pointQuota: true,
          joinedAt: true,
        },
      }),
      db.$queryRaw<{ user_id: string | null; used: string | bigint | null }[]>`
        SELECT user_id, COALESCE(SUM(-delta), 0)::bigint AS used
        FROM credit_ledger
        WHERE tenant_id = ${tenantId}::uuid
          AND kind = 'consume'
          AND created_at >= ${monthStart}
        GROUP BY user_id
      `,
      db.$queryRaw<{ user_id: string; reserved: string | bigint | null }[]>`
        SELECT user_id, COALESCE(SUM(points_reserved), 0)::bigint AS reserved
        FROM tasks
        WHERE tenant_id = ${tenantId}::uuid
          AND status NOT IN ('finished', 'failed', 'timeout')
          AND created_at >= ${monthStart}
        GROUP BY user_id
      `,
    ])
    return { memberRows: members, settledByUser: settled, reservedByUser: reserved }
  })

  const userIds = memberRows.map((m) => m.userId)
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, email: true, phone: true, nickname: true },
      })
    : []
  const userMap = new Map(users.map((u) => [u.id, u]))

  const usageMap = new Map<string, number>()
  for (const row of settledByUser) {
    if (!row.user_id) continue
    usageMap.set(row.user_id, (usageMap.get(row.user_id) ?? 0) + Number(row.used ?? 0))
  }
  for (const row of reservedByUser) {
    usageMap.set(row.user_id, (usageMap.get(row.user_id) ?? 0) + Number(row.reserved ?? 0))
  }

  return {
    tenant,
    members: memberRows.map((m) => {
      const u = userMap.get(m.userId)
      return {
        tenantId: m.tenantId,
        userId: m.userId,
        email: u?.email ?? null,
        phone: u?.phone ?? null,
        nickname: u?.nickname ?? null,
        role: m.role,
        department: m.department,
        pointQuota: m.pointQuota,
        monthlyUsedPoints: usageMap.get(m.userId) ?? 0,
        joinedAt: m.joinedAt.toISOString(),
      }
    }),
  }
}

export type UpdateOrgMemberOutcome =
  | {
      ok: true
      member: {
        tenantId: string
        userId: string
        role: string
        department: string | null
        pointQuota: number | null
        joinedAt: string
      }
    }
  | { ok: false; reason: "NOT_IN_TENANT" | "LAST_OWNER" }

/** 更新当前机构成员的角色 / 月度额度 / 部门（跨租户成员被 RLS 隔离返 NOT_IN_TENANT） */
export async function updateOrgMemberRecord(input: {
  tenantId: string
  targetUserId: string
  actorUserId: string
  role?: "tenant_owner" | "tenant_admin" | "designer" | "viewer"
  pointQuota?: number | null
  department?: string | null
}): Promise<UpdateOrgMemberOutcome> {
  return withTenant(input.tenantId, async (db) => {
    const existing = await db.tenantMember.findFirst({
      where: { tenantId: input.tenantId, userId: input.targetUserId },
      select: { tenantId: true, userId: true, role: true, pointQuota: true, department: true },
    })
    if (!existing) return { ok: false as const, reason: "NOT_IN_TENANT" as const }

    if (existing.role === "tenant_owner" && input.role && input.role !== "tenant_owner") {
      const owners = await db.tenantMember.count({
        where: { tenantId: input.tenantId, role: "tenant_owner" },
      })
      if (owners <= 1) return { ok: false as const, reason: "LAST_OWNER" as const }
    }

    const updated = await db.tenantMember.update({
      where: {
        tenantId_userId: { tenantId: input.tenantId, userId: input.targetUserId },
      },
      data: {
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.pointQuota !== undefined ? { pointQuota: input.pointQuota } : {}),
        ...(input.department !== undefined ? { department: input.department } : {}),
      },
      select: {
        tenantId: true,
        userId: true,
        role: true,
        department: true,
        pointQuota: true,
        joinedAt: true,
      },
    })

    await db.auditLog.create({
      data: {
        tenantId: input.tenantId,
        userId: input.actorUserId,
        action: "tenant.member.update",
        target: input.targetUserId,
        detail: {
          role: input.role,
          pointQuota: input.pointQuota,
          department: input.department,
        } as Prisma.InputJsonValue,
      },
    })

    return {
      ok: true as const,
      member: {
        ...updated,
        joinedAt: updated.joinedAt.toISOString(),
      },
    }
  })
}

/** 移出当前机构成员（保留至少一位所有者） */
export async function removeOrgMemberRecord(input: {
  tenantId: string
  targetUserId: string
  actorUserId: string
}): Promise<{ ok: true } | { ok: false; reason: "NOT_IN_TENANT" | "LAST_OWNER" }> {
  return withTenant(input.tenantId, async (db) => {
    const existing = await db.tenantMember.findFirst({
      where: { tenantId: input.tenantId, userId: input.targetUserId },
      select: { role: true },
    })
    if (!existing) return { ok: false as const, reason: "NOT_IN_TENANT" as const }

    if (existing.role === "tenant_owner") {
      const owners = await db.tenantMember.count({
        where: { tenantId: input.tenantId, role: "tenant_owner" },
      })
      if (owners <= 1) return { ok: false as const, reason: "LAST_OWNER" as const }
    }

    await db.tenantMember.delete({
      where: {
        tenantId_userId: { tenantId: input.tenantId, userId: input.targetUserId },
      },
    })

    await db.auditLog.create({
      data: {
        tenantId: input.tenantId,
        userId: input.actorUserId,
        action: "tenant.member.remove",
        target: input.targetUserId,
        detail: { previousRole: existing.role } as Prisma.InputJsonValue,
      },
    })

    return { ok: true as const }
  })
}

/** 列出当前机构生成的邀请码 */
export async function listOrgInvites(tenantId: string): Promise<OrgInviteRecord[]> {
  return withTenant(tenantId, async (db) => {
    const rows = await db.tenantInvite.findMany({
      where: { tenantId },
      orderBy: [{ createdAt: "desc" }],
      take: 100,
    })
    return rows.map((r) => ({
      id: r.id,
      tenantId: r.tenantId,
      code: r.code,
      role: r.role,
      maxUses: r.maxUses,
      usedCount: r.usedCount,
      expiresAt: r.expiresAt?.toISOString() ?? null,
      createdBy: r.createdBy,
      createdAt: r.createdAt.toISOString(),
    }))
  })
}

/** 创建当前机构邀请码 */
export async function createOrgInvite(input: {
  tenantId: string
  actorUserId: string
  role: "tenant_admin" | "designer" | "viewer"
  maxUses: number
  expiresAt: Date | null
}): Promise<OrgInviteRecord> {
  const code = `ORG-${randomBytes(5).toString("hex").toUpperCase()}`
  return withTenant(input.tenantId, async (db) => {
    const created = await db.tenantInvite.create({
      data: {
        tenantId: input.tenantId,
        code,
        role: input.role,
        maxUses: input.maxUses,
        usedCount: 0,
        expiresAt: input.expiresAt,
        createdBy: input.actorUserId,
      },
    })

    await db.auditLog.create({
      data: {
        tenantId: input.tenantId,
        userId: input.actorUserId,
        action: "tenant.invite.create",
        target: created.code,
        detail: { role: created.role, maxUses: created.maxUses } as Prisma.InputJsonValue,
      },
    })

    return {
      id: created.id,
      tenantId: created.tenantId,
      code: created.code,
      role: created.role,
      maxUses: created.maxUses,
      usedCount: created.usedCount,
      expiresAt: created.expiresAt?.toISOString() ?? null,
      createdBy: created.createdBy,
      createdAt: created.createdAt.toISOString(),
    }
  })
}

export type RedeemInviteOutcome =
  | { ok: true; tenantId: string; tenantName: string; role: string }
  | {
      ok: false
      reason: "NOT_FOUND" | "INVITE_EXPIRED" | "INVITE_EXHAUSTED" | "ALREADY_MEMBER" | "SEAT_LIMIT_EXCEEDED"
    }

/**
 * 原子核销邀请码加入机构（T18）：
 *   1) 全局索引查 invite.tenantId 与 tenant.seatLimit
 *   2) 进入 withTenant(tenantId) 对 tenant_invites 加 FOR UPDATE 行锁，防并发超卖 max_uses
 *   3) 校验过期(422) / max_uses 用尽(409) / 已是成员(409) / 席位满(422)
 */
export async function redeemOrgInvite(input: {
  code: string
  userId: string
  now?: Date
}): Promise<RedeemInviteOutcome> {
  const now = input.now ?? new Date()
  const lookup = await prisma.tenantInvite.findUnique({
    where: { code: input.code },
    select: { id: true, tenantId: true },
  })
  if (!lookup) return { ok: false, reason: "NOT_FOUND" }

  const tenant = await prisma.tenant.findUnique({
    where: { id: lookup.tenantId },
    select: { id: true, name: true, seatLimit: true, status: true },
  })
  if (!tenant || tenant.status !== "active") return { ok: false, reason: "NOT_FOUND" }

  return withTenant(tenant.id, async (db) => {
    const locked = await db.$queryRaw<
      { id: string; role: string; max_uses: number; used_count: number; expires_at: Date | null }[]
    >`
      SELECT id, role, max_uses, used_count, expires_at
      FROM tenant_invites
      WHERE id = ${lookup.id}::uuid AND tenant_id = ${tenant.id}::uuid
      FOR UPDATE
    `
    const inv = locked[0]
    if (!inv) return { ok: false as const, reason: "NOT_FOUND" as const }
    if (inv.expires_at && inv.expires_at <= now) {
      return { ok: false as const, reason: "INVITE_EXPIRED" as const }
    }
    if (inv.used_count >= inv.max_uses) {
      return { ok: false as const, reason: "INVITE_EXHAUSTED" as const }
    }

    const already = await db.tenantMember.findFirst({
      where: { tenantId: tenant.id, userId: input.userId },
      select: { userId: true },
    })
    if (already) return { ok: false as const, reason: "ALREADY_MEMBER" as const }

    const memberCount = await db.tenantMember.count({ where: { tenantId: tenant.id } })
    if (memberCount >= tenant.seatLimit) {
      return { ok: false as const, reason: "SEAT_LIMIT_EXCEEDED" as const }
    }

    await db.tenantInvite.update({
      where: { id: inv.id },
      data: { usedCount: { increment: 1 } },
    })

    await db.tenantMember.create({
      data: {
        tenantId: tenant.id,
        userId: input.userId,
        role: inv.role,
      },
    })

    await db.auditLog.create({
      data: {
        tenantId: tenant.id,
        userId: input.userId,
        action: "tenant.invite.redeem",
        target: input.code,
        detail: { role: inv.role } as Prisma.InputJsonValue,
      },
    })

    return {
      ok: true as const,
      tenantId: tenant.id,
      tenantName: tenant.name,
      role: inv.role,
    }
  })
}
