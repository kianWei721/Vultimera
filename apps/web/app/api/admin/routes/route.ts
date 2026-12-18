import { NextRequest } from "next/server"
import { ADMIN_MESSAGE, AppError } from "@moto/shared"
import { parseAdminRouteUpdateInput } from "@moto/domain"
import { listAdminModelRoutes, updateAdminModelRoute } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireAdminSession } from "@/lib/session"

/** GET /api/admin/routes：查询全部模型线路定价配置 */
export async function GET() {
  try {
    await requireAdminSession()
    const routes = await listAdminModelRoutes()
    return ok({ routes }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return handleError(e)
  }
}

/** PATCH /api/admin/routes：实时改价，前台下一次生成按新价扣分 */
export async function PATCH(req: NextRequest) {
  try {
    let body: unknown
    try {
      body = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }
    const input = parseAdminRouteUpdateInput(body)
    const session = await requireAdminSession()

    const updated = await updateAdminModelRoute({
      adminUserId: session.user.id,
      adminTenantId: session.tenantId,
      ...input,
    })
    if (!updated) return fail("NOT_FOUND", ADMIN_MESSAGE.routeNotFound)
    return ok({ route: updated })
  } catch (e) {
    return handleError(e)
  }
}
