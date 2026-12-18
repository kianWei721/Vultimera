import { z } from "zod"
import { findRechargePlan } from "@moto/domain"
import { AppError } from "@moto/shared"
import { handleError, ok } from "@/lib/api-response"
import { canRecharge, checkRechargeOrigin, currentRechargeOrders, startRecharge } from "@/lib/recharge"
import { requireSession } from "@/lib/session"

const schema = z.object({ amountCny: z.number().int(), paymentProvider: z.enum(["alipay", "wechat"]) })
const headers = { "Cache-Control": "private, no-store" }

export async function GET() {
  try {
    const session = await requireSession()
    return ok({ orders: await currentRechargeOrders(session) }, { headers })
  } catch (error) {
    return handleError(error)
  }
}

export async function POST(req: Request) {
  try {
    if (req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      throw new AppError("INVALID_PARAM")
    }
    const body = schema.safeParse(await req.json().catch(() => null))
    if (!body.success) throw new AppError("INVALID_PARAM")
    const plan = findRechargePlan(body.data.amountCny)
    if (!plan) throw new AppError("INVALID_PARAM")
    const session = await requireSession()
    checkRechargeOrigin(req)
    if (!canRecharge(session)) throw new AppError("NO_ACCESS_PERMISSION")
    return ok(await startRecharge(session, plan, body.data.paymentProvider), { headers, status: 201 })
  } catch (error) {
    return handleError(error)
  }
}
