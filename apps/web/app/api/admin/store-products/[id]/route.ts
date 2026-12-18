import type { NextRequest } from "next/server"
import { updateSystemStoreProduct } from "@moto/db"
import { parseAdminProductId, parseAdminProductPatch } from "@/lib/admin-store-product-input"
import { assertSameOrigin, fail, handleError, ok } from "@/lib/api-response"
import { requireAdminSession } from "@/lib/session"

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = parseAdminProductId((await params).id)
    const patch = parseAdminProductPatch(await req.json().catch(() => null))
    const { tenantId, user } = await requireAdminSession()
    assertSameOrigin(req)
    return await updateSystemStoreProduct({ tenantId, userId: user.id }, id, patch) ? ok({ id }) : fail("NOT_FOUND")
  } catch (error) {
    return handleError(error)
  }
}
