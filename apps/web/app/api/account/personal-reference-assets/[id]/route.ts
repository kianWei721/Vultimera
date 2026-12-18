import { NextRequest } from "next/server"
import { isValidAssetUuid } from "@moto/domain"
import { ok, fail, handleError } from "@/lib/api-response"
import { deleteOwnedAsset } from "@/lib/storage/delete-owned-asset"
import { requireSession } from "@/lib/session"

/** DELETE /api/account/personal-reference-assets/[id]：删除个人素材（不存在返 404） */
export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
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
