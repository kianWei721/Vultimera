import { NextRequest } from "next/server"
import { AppError, TENANT_COOKIE_NAME, TENANT_MESSAGE } from "@moto/shared"
import {
  canManageOrgMembers,
  parseCreateInviteInput,
  parseRedeemInviteCode,
} from "@moto/domain"
import { createOrgInvite, listOrgInvites, redeemOrgInvite } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession, SESSION_MAX_AGE } from "@/lib/session"

/** GET /api/tenants/invites：查询当前机构邀请码列表（designer / viewer → 403） */
export async function GET() {
  try {
    const session = await requireSession()
    if (!canManageOrgMembers(session.user.tenantRole, session.user.role)) {
      return fail("FORBIDDEN", TENANT_MESSAGE.memberManageForbidden)
    }

    const invites = await listOrgInvites(session.tenantId)
    return ok({ invites }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return handleError(e)
  }
}

/**
 * POST /api/tenants/invites（T18）：
 *   - 携带 { code }：核销邀请码加入目标机构（max_uses 用尽 → 409 INVITE_EXHAUSTED）
 *   - 否则：机构管理员签发新邀请码（designer / viewer → 403 FORBIDDEN）
 */
export async function POST(req: NextRequest) {
  try {
    let raw: unknown
    try {
      raw = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }

    if (
      raw &&
      typeof raw === "object" &&
      !Array.isArray(raw) &&
      "code" in (raw as Record<string, unknown>)
    ) {
      const code = parseRedeemInviteCode(raw)
      const session = await requireSession()
      const res = await redeemOrgInvite({ code, userId: session.user.id })
      if (!res.ok) {
        if (res.reason === "NOT_FOUND") return fail("NOT_FOUND", TENANT_MESSAGE.inviteNotFound)
        return fail(res.reason)
      }
      const response = ok({
        joined: true,
        tenantId: res.tenantId,
        tenantName: res.tenantName,
        role: res.role,
      })
      response.cookies.set(TENANT_COOKIE_NAME, res.tenantId, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: SESSION_MAX_AGE,
      })
      return response
    }

    const input = parseCreateInviteInput(raw)
    const session = await requireSession()
    if (!canManageOrgMembers(session.user.tenantRole, session.user.role)) {
      return fail("FORBIDDEN", TENANT_MESSAGE.memberManageForbidden)
    }

    const expiresAt =
      input.expiresInHours === null
        ? null
        : new Date(Date.now() + input.expiresInHours * 3600 * 1000)

    const invite = await createOrgInvite({
      tenantId: session.tenantId,
      actorUserId: session.user.id,
      role: input.role,
      maxUses: input.maxUses,
      expiresAt,
    })
    return ok({ invite }, { status: 201 })
  } catch (e) {
    return handleError(e)
  }
}
