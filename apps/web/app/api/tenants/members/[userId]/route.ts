import { NextRequest } from "next/server"
import { AppError, TENANT_MESSAGE, type TenantRole } from "@moto/shared"
import {
  canManageOrgMembers,
  canModifyMemberRole,
  isTenantRole,
  parseUpdateOrgMemberInput,
  parseUuidParam,
} from "@moto/domain"
import { findTenantMember, removeOrgMemberRecord, updateOrgMemberRecord } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"

type RouteCtx = { params: Promise<{ userId: string }> }

/**
 * PATCH /api/tenants/members/[userId]（T17 / T02 + T18）
 * 校验顺序：参数(400) → 鉴权(401) → RBAC 权限与跨租户边界(403) → RLS 更新。
 */
export async function PATCH(req: NextRequest, context: RouteCtx) {
  try {
    const targetUserId = parseUuidParam((await context.params).userId)
    let raw: unknown
    try {
      raw = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }
    const patch = parseUpdateOrgMemberInput(raw)

    const session = await requireSession()
    if (!canManageOrgMembers(session.user.tenantRole, session.user.role)) {
      return fail("FORBIDDEN", TENANT_MESSAGE.memberManageForbidden)
    }

    if (patch.tenantId && patch.tenantId.toLowerCase() !== session.tenantId.toLowerCase()) {
      return fail("TENANT_FORBIDDEN")
    }

    const target = await findTenantMember(session.tenantId, targetUserId)
    if (!target) {
      return fail("TENANT_FORBIDDEN")
    }

    const actorRole: TenantRole =
      session.user.role === "admin"
        ? "platform_owner"
        : isTenantRole(session.user.tenantRole ?? "")
          ? (session.user.tenantRole as TenantRole)
          : "viewer"
    const targetRole: TenantRole = isTenantRole(target.role) ? target.role : "designer"
    if (!canModifyMemberRole(actorRole, targetRole, patch.role)) {
      return fail("FORBIDDEN", TENANT_MESSAGE.roleEscalationForbidden)
    }

    const res = await updateOrgMemberRecord({
      tenantId: session.tenantId,
      targetUserId,
      actorUserId: session.user.id,
      role: patch.role,
      pointQuota: patch.pointQuota,
      department: patch.department,
    })

    if (!res.ok) {
      if (res.reason === "LAST_OWNER") {
        return fail("INVALID_PARAM", TENANT_MESSAGE.cannotDemoteLastOwner)
      }
      return fail("TENANT_FORBIDDEN")
    }

    return ok({ member: res.member })
  } catch (e) {
    return handleError(e)
  }
}

/** DELETE /api/tenants/members/[userId]：移出机构成员（designer / viewer → 403；跨租户 → 403） */
export async function DELETE(_req: NextRequest, context: RouteCtx) {
  try {
    const targetUserId = parseUuidParam((await context.params).userId)
    const session = await requireSession()
    if (!canManageOrgMembers(session.user.tenantRole, session.user.role)) {
      return fail("FORBIDDEN", TENANT_MESSAGE.memberManageForbidden)
    }

    const target = await findTenantMember(session.tenantId, targetUserId)
    if (!target) {
      return fail("TENANT_FORBIDDEN")
    }

    const actorRole: TenantRole =
      session.user.role === "admin"
        ? "platform_owner"
        : isTenantRole(session.user.tenantRole ?? "")
          ? (session.user.tenantRole as TenantRole)
          : "viewer"
    const targetRole: TenantRole = isTenantRole(target.role) ? target.role : "designer"
    if (!canModifyMemberRole(actorRole, targetRole)) {
      return fail("FORBIDDEN", TENANT_MESSAGE.roleEscalationForbidden)
    }

    const res = await removeOrgMemberRecord({
      tenantId: session.tenantId,
      targetUserId,
      actorUserId: session.user.id,
    })
    if (!res.ok) {
      if (res.reason === "LAST_OWNER") {
        return fail("INVALID_PARAM", TENANT_MESSAGE.cannotDemoteLastOwner)
      }
      return fail("TENANT_FORBIDDEN")
    }

    return ok({ removed: true, userId: targetUserId })
  } catch (e) {
    return handleError(e)
  }
}
