import { NextRequest } from "next/server"
import { AppError, DISTRIBUTION_MESSAGE } from "@moto/shared"
import {
  canManageOrgMembers,
  parsePayoutActionInput,
  parseUuidParam,
  resolveNextPayoutStatus,
} from "@moto/domain"
import { transitionPayoutStatusAtomic } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"

/**
 * PATCH /api/distributors/payouts/[id]（T24）
 * 管理员审批 / 驳回 / 确认打款（未审核直接打款 → 409 PAYOUT_STATE_CONFLICT）。
 */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const payoutId = parseUuidParam((await context.params).id)
    let raw: unknown
    try {
      raw = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }
    const action = parsePayoutActionInput(raw)

    const session = await requireSession()
    if (!canManageOrgMembers(session.user.tenantRole, session.user.role)) {
      return fail("FORBIDDEN")
    }

    const res = await transitionPayoutStatusAtomic({
      tenantId: session.tenantId,
      payoutId,
      actorUserId: session.user.id,
      computeNextStatus: (currentStatus) =>
        resolveNextPayoutStatus(currentStatus, action) as "approved" | "rejected" | "paid",
    })

    if (!res.ok) {
      return fail("NOT_FOUND", DISTRIBUTION_MESSAGE.payoutNotFound)
    }

    return ok({ payout: res.payout })
  } catch (e) {
    return handleError(e)
  }
}
