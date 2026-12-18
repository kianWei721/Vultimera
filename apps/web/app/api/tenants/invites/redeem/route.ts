import { NextRequest } from "next/server"
import { AppError, TENANT_COOKIE_NAME, TENANT_MESSAGE } from "@moto/shared"
import { parseRedeemInviteCode } from "@moto/domain"
import { redeemOrgInvite } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession, SESSION_MAX_AGE } from "@/lib/session"

/** POST /api/tenants/invites/redeem：核销邀请码加入机构（max_uses 用尽 → 409） */
export async function POST(req: NextRequest) {
  try {
    let raw: unknown
    try {
      raw = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }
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
  } catch (e) {
    return handleError(e)
  }
}
