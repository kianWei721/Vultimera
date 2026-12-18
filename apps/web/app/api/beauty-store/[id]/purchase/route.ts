import type { NextRequest } from "next/server"
import { z } from "zod"
import { AppError, STORE_CATEGORY_IDS, STORE_TIERS } from "@moto/shared"
import { handleError, ok } from "@/lib/api-response"
import { purchaseBeautyStoreOffer } from "@/lib/beauty-store"
import { requireSession } from "@/lib/session"

const productIdSchema = z.string().uuid()
const purchaseSchema = z.object({
  categoryId: z.enum(STORE_CATEGORY_IDS),
  tier: z.enum(STORE_TIERS),
})

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const mediaType = req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()
    if (mediaType !== "application/json") throw new AppError("INVALID_PARAM")
    const product = productIdSchema.safeParse((await context.params).id)
    const input = purchaseSchema.safeParse(await req.json().catch(() => null))
    if (!product.success || !input.success) throw new AppError("INVALID_PARAM")
    const session = await requireSession()
    const origin = req.headers.get("origin")
    const requestUrl = new URL(req.url)
    const host = req.headers.get("host")
    if (host) requestUrl.host = host
    if ((origin && origin !== requestUrl.origin) || session.user.tenantRole === "viewer") {
      throw new AppError("FORBIDDEN")
    }
    const { categoryId, tier } = input.data
    return ok(await purchaseBeautyStoreOffer(session, product.data, categoryId, tier), {
      headers: { "Cache-Control": "private, no-store" },
    })
  } catch (error) {
    return handleError(error)
  }
}
