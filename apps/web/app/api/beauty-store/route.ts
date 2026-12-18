import type { NextRequest } from "next/server"
import { z } from "zod"
import { AppError, STORE_CATEGORY_IDS } from "@moto/shared"
import { handleError, ok } from "@/lib/api-response"
import { loadBeautyStore } from "@/lib/beauty-store"
import { resolveSession } from "@/lib/session"

const categorySchema = z.enum(STORE_CATEGORY_IDS).default("nose")

export async function GET(req: NextRequest) {
  try {
    const category = categorySchema.safeParse(req.nextUrl.searchParams.get("category") ?? undefined)
    if (!category.success) throw new AppError("INVALID_PARAM")
    const session = await resolveSession()
    return ok(await loadBeautyStore(category.data, session.authenticated ? session : null), {
      headers: { "Cache-Control": "private, no-store" },
    })
  } catch (error) {
    return handleError(error)
  }
}
