import { NextRequest } from "next/server"
import { AppError } from "@moto/shared"
import { parsePersonalReferenceCreateInput, toAssetItemDTO } from "@moto/domain"
import { addPersonalReferenceAsset, listPersonalReferenceAssets } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"

/** GET /api/account/personal-reference-assets：我的形象/服装/场景素材列表 */
export async function GET() {
  try {
    const session = await requireSession()
    const rows = await listPersonalReferenceAssets(session.tenantId, session.user.id)
    return ok({ assets: rows.map(toAssetItemDTO) }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return handleError(e)
  }
}

/** POST /api/account/personal-reference-assets：归类或新增个人参考素材 */
export async function POST(req: NextRequest) {
  try {
    let body: unknown
    try {
      body = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }
    const input = parsePersonalReferenceCreateInput(body)
    const session = await requireSession()

    const row = await addPersonalReferenceAsset({
      tenantId: session.tenantId,
      userId: session.user.id,
      category: input.category,
      assetId: input.assetId,
      url: input.url,
    })
    if (!row) return fail("NOT_FOUND")

    return ok({ asset: toAssetItemDTO(row) }, { status: 201 })
  } catch (e) {
    return handleError(e)
  }
}
