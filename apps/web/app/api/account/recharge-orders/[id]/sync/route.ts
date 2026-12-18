import { z } from "zod"
import { AppError } from "@moto/shared"
import { handleError, ok } from "@/lib/api-response"
import { checkRechargeOrigin, syncRechargeOrder } from "@/lib/recharge"
import { requireSession } from "@/lib/session"

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const id = z.string().uuid().safeParse((await context.params).id)
    if (!id.success) throw new AppError("INVALID_PARAM")
    const session = await requireSession()
    checkRechargeOrigin(req)
    return ok(await syncRechargeOrder(session, id.data), {
      headers: { "Cache-Control": "private, no-store" },
    })
  } catch (error) {
    return handleError(error)
  }
}
