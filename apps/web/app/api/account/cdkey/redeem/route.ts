import { redeemCdkey } from "@moto/db"
import { AppError } from "@moto/shared"
import { assertSameOrigin, handleError, ok } from "@/lib/api-response"
import { parseCdkeyRedeem } from "@/lib/cdkey"
import { requireSession } from "@/lib/session"

export async function POST(req: Request) {
  try {
    if (req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      throw new AppError("INVALID_PARAM")
    }
    const code = parseCdkeyRedeem(await req.json().catch(() => null))
    const session = await requireSession()
    assertSameOrigin(req)
    if (session.user.tenantRole === "viewer") throw new AppError("FORBIDDEN")
    return ok(await redeemCdkey({ tenantId: session.tenantId, userId: session.user.id }, code), {
      headers: { "Cache-Control": "private, no-store" },
    })
  } catch (error) {
    return handleError(error)
  }
}
