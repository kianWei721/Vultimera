import { NextRequest } from "next/server"
import { isValidAssetUuid } from "@moto/domain"
import { getUserAssetDetail } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"
import { keyBelongsToTenant, signGetUrl } from "@/lib/storage"

/**
 * GET /api/storage/presign?assetId=<uuid>（或 ?key=tenants/{tid}/assets/...）
 * 为当前租户所属资产签发带租户前缀绑定的预签名访问 URL（T17 / T05）。
 */
export async function GET(req: NextRequest) {
  try {
    const assetId = req.nextUrl.searchParams.get("assetId")?.trim() ?? ""
    const rawKey = req.nextUrl.searchParams.get("key")?.trim() ?? ""
    if (!assetId && !rawKey) {
      return fail("INVALID_PARAM")
    }
    if (assetId && !isValidAssetUuid(assetId)) {
      return fail("INVALID_PARAM")
    }

    const session = await requireSession()
    let storageKey = rawKey

    if (assetId) {
      const asset = await getUserAssetDetail(session.tenantId, session.user.id, assetId)
      if (!asset) return fail("NOT_FOUND")
      storageKey = asset.storageKey
    }

    if (!keyBelongsToTenant(session.tenantId, storageKey)) return fail("TENANT_FORBIDDEN")
    const signed = signGetUrl({
      tenantId: session.tenantId,
      storageKey,
      expiresInSec: 300,
    })

    return ok(
      {
        url: signed.url,
        storageKey: signed.storageKey,
        expiresAt: signed.expiresAt,
      },
      { headers: { "Cache-Control": "no-store" } },
    )
  } catch (e) {
    return handleError(e)
  }
}
