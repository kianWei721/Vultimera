import type { NextRequest } from "next/server"
import { createSystemStoreProduct, listSystemStoreProducts } from "@moto/db"
import { parseAdminProductCreate, parseAdminProductList } from "@/lib/admin-store-product-input"
import { assertSameOrigin, fail, handleError, ok } from "@/lib/api-response"
import { requireAdminSession } from "@/lib/session"

export async function GET(req: NextRequest) {
  try {
    const query = parseAdminProductList({
      category: req.nextUrl.searchParams.get("category") ?? undefined,
      search: req.nextUrl.searchParams.get("search") ?? undefined,
    })
    const { tenantId } = await requireAdminSession()
    const products = await listSystemStoreProducts(tenantId, { categoryId: query.category, search: query.search })
    return ok({ products }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    return handleError(error)
  }
}

export async function POST(req: NextRequest) {
  try {
    const input = parseAdminProductCreate(await req.json().catch(() => null))
    const { tenantId, user } = await requireAdminSession()
    assertSameOrigin(req)
    const product = await createSystemStoreProduct({ tenantId, userId: user.id }, input)
    return product ? ok(product, { status: 201 }) : fail("STORE_PRODUCT_EXISTS")
  } catch (error) {
    return handleError(error)
  }
}
