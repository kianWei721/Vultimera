import { z } from "zod"
import { AppError } from "@moto/shared"
import { handleError } from "@/lib/api-response"
import { rechargeCheckoutUrl } from "@/lib/recharge"
import { requireSession } from "@/lib/session"

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const id = z.string().uuid().safeParse((await context.params).id)
    if (!id.success) throw new AppError("INVALID_PARAM")
    const session = await requireSession()
    const url = await rechargeCheckoutUrl(session, id.data)
    return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "private, no-store" } })
  } catch (error) {
    return handleError(error)
  }
}
