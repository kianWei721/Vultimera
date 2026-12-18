import { AppError } from "@moto/shared"
import { processAlipayNotify } from "@/lib/recharge"

export async function POST(req: Request) {
  try {
    const type = req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()
    if (type !== "application/x-www-form-urlencoded") throw new AppError("INVALID_PARAM")
    await processAlipayNotify(await req.text())
    return new Response("success")
  } catch (error) {
    return new Response("failure", { status: error instanceof AppError ? error.status : 500 })
  }
}
