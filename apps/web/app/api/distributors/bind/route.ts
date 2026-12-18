import { NextRequest } from "next/server"
import { AppError, DISTRIBUTION_MESSAGE } from "@moto/shared"
import { computeAttributionExpiry, parseBindDistributorInput } from "@moto/domain"
import { bindBuyerDistributor } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"

/** POST /api/distributors/bind：买家绑定分销邀请码（30 天归因窗口，自绑拦截） */
export async function POST(req: NextRequest) {
  try {
    let raw: unknown
    try {
      raw = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }
    const input = parseBindDistributorInput(raw)
    const session = await requireSession()

    const now = new Date()
    const res = await bindBuyerDistributor({
      tenantId: session.tenantId,
      buyerUserId: session.user.id,
      code: input.code,
      channel: input.channel,
      expiresAt: computeAttributionExpiry(now),
      now,
    })
    if (!res.ok) {
      if (res.reason === "SELF_BIND") {
        return fail("INVALID_PARAM", DISTRIBUTION_MESSAGE.selfBindBlocked)
      }
      return fail("NOT_FOUND", DISTRIBUTION_MESSAGE.distributorNotFound)
    }

    return ok({ binding: res })
  } catch (e) {
    return handleError(e)
  }
}
