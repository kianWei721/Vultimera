/**
 * 组织与成员 RBAC 五角色、邀请码校验与月度积分额度纯领域逻辑（T18）。
 * 所有角色常量来自 @moto/shared，不散落魔术字符串。
 */
import {
  AppError,
  ORG_GENERATE_ROLES,
  ORG_INVITE_ROLES,
  ORG_MANAGER_ROLES,
  ORG_MEMBER_ROLES,
  ROLE_RANK,
  TENANT_MESSAGE,
  TENANT_ROLES,
  type OrgInviteRole,
  type OrgMemberRole,
  type TenantRole,
} from "@moto/shared"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isTenantRole(value: string): value is TenantRole {
  return (TENANT_ROLES as readonly string[]).includes(value)
}

export function isOrgMemberRole(value: string): value is OrgMemberRole {
  return (ORG_MEMBER_ROLES as readonly string[]).includes(value)
}

export function isOrgInviteRole(value: string): value is OrgInviteRole {
  return (ORG_INVITE_ROLES as readonly string[]).includes(value)
}

/** 是否有权管理机构成员与邀请码（platform_owner / tenant_owner / tenant_admin；designer 与 viewer 一律禁止） */
export function canManageOrgMembers(
  tenantRole: TenantRole | string | null | undefined,
  globalRole?: string | null,
): boolean {
  if (globalRole === "admin") return true
  if (!tenantRole) return false
  return (ORG_MANAGER_ROLES as readonly string[]).includes(tenantRole)
}

/** 是否允许在机构内发起生图（viewer 仅只读，禁止生图） */
export function canGenerateWithTenantRole(
  tenantRole: TenantRole | string | null | undefined,
  globalRole?: string | null,
): boolean {
  if (globalRole === "admin") return true
  if (!tenantRole) return true
  return (ORG_GENERATE_ROLES as readonly string[]).includes(tenantRole)
}

/** 校验操作者角色是否允许修改目标成员的现有/目标角色（防越权提权或改高阶成员） */
export function canModifyMemberRole(
  actorRole: TenantRole,
  targetCurrentRole: TenantRole,
  nextRole?: TenantRole,
): boolean {
  if (actorRole === "platform_owner") return true
  if (!canManageOrgMembers(actorRole)) return false
  if (ROLE_RANK[targetCurrentRole] > ROLE_RANK[actorRole]) return false
  if (nextRole && ROLE_RANK[nextRole] > ROLE_RANK[actorRole]) return false
  return true
}

/** 计算当前 UTC 自然月起始时刻（00:00:00.000Z） */
export function getUtcMonthStart(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0))
}

export interface MemberQuotaVerdict {
  allowed: boolean
  pointQuota: number | null
  usedPoints: number
  remainingPoints: number | null
}

/**
 * 成员月度额度判定（T18）：
 *   - pointQuota === null 表示不设个人月上限（仅受机构池总余额限制）
 *   - pointQuota >= 0 时，本月已结算消耗 + 进行中任务预扣 + 本次所需 > pointQuota → 拒绝（402 INSUFFICIENT_POINTS）
 */
export function evaluateMemberMonthlyQuota(input: {
  pointQuota: number | null
  settledPointsThisMonth: number
  activeReservedPointsThisMonth: number
  requiredPoints: number
}): MemberQuotaVerdict {
  const usedPoints = Math.max(0, input.settledPointsThisMonth) + Math.max(0, input.activeReservedPointsThisMonth)
  if (input.pointQuota === null) {
    return { allowed: true, pointQuota: null, usedPoints, remainingPoints: null }
  }
  const remaining = Math.max(0, input.pointQuota - usedPoints)
  const allowed = usedPoints + Math.max(0, input.requiredPoints) <= input.pointQuota
  return {
    allowed,
    pointQuota: input.pointQuota,
    usedPoints,
    remainingPoints: remaining,
  }
}

export interface CreateInviteInput {
  role: OrgInviteRole
  maxUses: number
  expiresInHours: number | null
}

export function parseCreateInviteInput(raw: unknown): CreateInviteInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("INVALID_PARAM")
  }
  const obj = raw as Record<string, unknown>
  const roleRaw = typeof obj.role === "string" ? obj.role.trim() : "designer"
  if (!isOrgInviteRole(roleRaw)) {
    throw new AppError("INVALID_PARAM", TENANT_MESSAGE.invalidInviteRole)
  }

  const maxUses = obj.maxUses === undefined ? 1 : Number(obj.maxUses)
  if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1000) {
    throw new AppError("INVALID_PARAM", TENANT_MESSAGE.invalidMaxUses)
  }

  let expiresInHours: number | null = 72
  if (obj.expiresInHours === null || obj.expiresInHours === "") {
    expiresInHours = null
  } else if (obj.expiresInHours !== undefined) {
    const h = Number(obj.expiresInHours)
    if (!Number.isFinite(h) || h < 1 || h > 24 * 365) {
      throw new AppError("INVALID_PARAM")
    }
    expiresInHours = Math.round(h)
  }

  return { role: roleRaw, maxUses, expiresInHours }
}

export function parseRedeemInviteCode(raw: unknown): string {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("INVALID_PARAM", TENANT_MESSAGE.invalidInviteCode)
  }
  const code = typeof (raw as Record<string, unknown>).code === "string"
    ? ((raw as Record<string, unknown>).code as string).trim().toUpperCase()
    : ""
  if (!code || code.length < 4 || code.length > 64) {
    throw new AppError("INVALID_PARAM", TENANT_MESSAGE.invalidInviteCode)
  }
  return code
}

export interface UpdateOrgMemberInput {
  tenantId?: string | null
  role?: OrgMemberRole
  pointQuota?: number | null
  department?: string | null
}

export function parseUpdateOrgMemberInput(raw: unknown): UpdateOrgMemberInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("INVALID_PARAM")
  }
  const obj = raw as Record<string, unknown>
  const out: UpdateOrgMemberInput = {}

  if (obj.tenantId !== undefined && obj.tenantId !== null && obj.tenantId !== "") {
    if (typeof obj.tenantId !== "string" || !UUID_RE.test(obj.tenantId.trim())) {
      throw new AppError("INVALID_PARAM", TENANT_MESSAGE.invalidTenantId)
    }
    out.tenantId = obj.tenantId.trim()
  }

  if (obj.role !== undefined) {
    if (typeof obj.role !== "string" || !isOrgMemberRole(obj.role.trim())) {
      throw new AppError("INVALID_PARAM", TENANT_MESSAGE.invalidMemberRole)
    }
    out.role = obj.role.trim() as OrgMemberRole
  }

  if (obj.pointQuota !== undefined) {
    if (obj.pointQuota === null || obj.pointQuota === "") {
      out.pointQuota = null
    } else {
      const q = Number(obj.pointQuota)
      if (!Number.isInteger(q) || q < 0 || q > 100_000_000) {
        throw new AppError("INVALID_PARAM", TENANT_MESSAGE.invalidQuota)
      }
      out.pointQuota = q
    }
  }

  if (obj.department !== undefined) {
    if (obj.department === null) {
      out.department = null
    } else if (typeof obj.department === "string") {
      const d = obj.department.trim()
      if (d.length > 64) throw new AppError("INVALID_PARAM")
      out.department = d || null
    } else {
      throw new AppError("INVALID_PARAM")
    }
  }

  if (out.role === undefined && out.pointQuota === undefined && out.department === undefined) {
    throw new AppError("INVALID_PARAM")
  }

  return out
}
