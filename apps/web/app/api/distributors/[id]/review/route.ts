import { NextRequest } from "next/server"
import { AppError, DISTRIBUTION_MESSAGE } from "@moto/shared"
import { canManageOrgMembers, parseDistributorReviewInput, parseUuidParam } from "@moto/domain"
import { reviewDistributorRecord } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"

/** PATCH /api/distributors/[id]/review：管理员审核分销商（active / rejected / suspended） */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const distributorId = parseUuidParam((await context.params).id)
    let raw: unknown
    try {
      raw = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }
    const input = parseDistributorReviewInput(raw)

    const session = await requireSession()
    if (!canManageOrgMembers(session.user.tenantRole, session.user.role)) {
      return fail("FORBIDDEN")
    }

    const updated = await reviewDistributorRecord({
      tenantId: session.tenantId,
      distributorId,
      actorUserId: session.user.id,
      status: input.status,
      rate: input.rate,
    })
    if (!updated) {
      return fail("NOT_FOUND", DISTRIBUTION_MESSAGE.distributorNotFound)
    }

    return ok({ distributor: updated })
  } catch (e) {
    return handleError(e)
  }
}
