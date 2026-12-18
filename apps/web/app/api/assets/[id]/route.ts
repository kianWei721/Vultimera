import { NextRequest } from "next/server"
import { AppError } from "@moto/shared"
import { isValidAssetUuid, parseAssetPatchInput, toAssetItemDTO } from "@moto/domain"
import { getUserAssetDetail, updateUserAsset } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { deleteOwnedAsset } from "@/lib/storage/delete-owned-asset"
import { requireSession } from "@/lib/session"

type RouteCtx = { params: Promise<{ id: string }> }

/** GET /api/assets/[id]：不存在或跨租户严格返 404「没有找到对应内容。」 */
export async function GET(_req: NextRequest, context: RouteCtx) {
  try {
    const session = await requireSession()
    const { id } = await context.params
    if (!isValidAssetUuid(id)) return fail("NOT_FOUND")

    const row = await getUserAssetDetail(session.tenantId, session.user.id, id)
    if (!row) return fail("NOT_FOUND")
    return ok({ asset: toAssetItemDTO(row) }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return handleError(e)
  }
}

/** PATCH /api/assets/[id]：收藏或移动目录（参数 → 鉴权 → 404/更新） */
export async function PATCH(req: NextRequest, context: RouteCtx) {
  try {
    let body: unknown
    try {
      body = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }
    const patch = parseAssetPatchInput(body)

    const session = await requireSession()
    const { id } = await context.params
    if (!isValidAssetUuid(id)) return fail("NOT_FOUND")

    const updated = await updateUserAsset(session.tenantId, session.user.id, id, patch)
    if (!updated) return fail("NOT_FOUND")
    return ok({ asset: toAssetItemDTO(updated) })
  } catch (e) {
    return handleError(e)
  }
}

/** DELETE /api/assets/[id]：删除资产并按需清理租户对象 */
export async function DELETE(_req: NextRequest, context: RouteCtx) {
  try {
    const session = await requireSession()
    const { id } = await context.params
    if (!isValidAssetUuid(id)) return fail("NOT_FOUND")

    if (!await deleteOwnedAsset(session.tenantId, session.user.id, id)) return fail("NOT_FOUND")
    return ok({ deleted: true, id })
  } catch (e) {
    return handleError(e)
  }
}
