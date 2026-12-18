import { NextRequest, NextResponse } from "next/server"
import { embedAigcMetadata, isValidAssetUuid, toAssetItemDTO } from "@moto/domain"
import { getUserAssetDetail } from "@moto/db"
import { fail, handleError } from "@/lib/api-response"
import { isStoreAssetKey, readStoreAssetFile, readTenantUploadFile } from "@/lib/local-storage"
import { requireSession } from "@/lib/session"

function mimeToExt(mime: string): string {
  if (mime.includes("webp")) return "webp"
  if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg"
  return "png"
}

/** GET /api/assets/[id]/download?preview=1：预览或原图下载（不存在/跨租户严格返 404） */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireSession()
    const { id } = await context.params
    if (!isValidAssetUuid(id)) return fail("NOT_FOUND")

    const row = await getUserAssetDetail(session.tenantId, session.user.id, id)
    if (!row) return fail("NOT_FOUND")

    const preview = req.nextUrl.searchParams.get("preview") === "1"
    const meta =
      typeof row.meta === "object" && row.meta !== null && !Array.isArray(row.meta)
        ? (row.meta as Record<string, unknown>)
        : {}
    let contentType = typeof meta.mimeType === "string" ? meta.mimeType : "image/png"
    let payload: Uint8Array | null = null

    const storeAsset =
      isStoreAssetKey(null, row.storageKey) || isStoreAssetKey(session.tenantId, row.storageKey)
    if (storeAsset) {
      const buf = await readStoreAssetFile(session.tenantId, row.storageKey)
      if (buf) payload = new Uint8Array(buf)
      contentType = "image/webp"
    } else if (row.storageKey.startsWith("tenants/")) {
      const buf = await readTenantUploadFile(session.tenantId, row.storageKey)
      if (buf) payload = new Uint8Array(buf)
    } else {
      const dto = toAssetItemDTO(row)
      if (dto.url.startsWith("http://") || dto.url.startsWith("https://")) {
        const upstream = await fetch(dto.url, { signal: AbortSignal.timeout(15_000) }).catch(() => null)
        if (!upstream || !upstream.ok) return fail("UPSTREAM_ERROR")
        const ct = upstream.headers.get("content-type")
        if (ct) contentType = ct.split(";")[0]?.trim() || contentType
        payload = new Uint8Array(await upstream.arrayBuffer())
      }
    }

    if (!payload) return fail("NOT_FOUND")
    const isAiGenerated = Boolean(row.taskId || storeAsset)
    if (isAiGenerated) {
      payload = embedAigcMetadata(payload, {
        contentProducer: "motoidea",
        produceId: row.id,
        taskId: row.taskId ?? undefined,
        model: typeof meta.model === "string" ? meta.model : undefined,
        provider: typeof meta.provider === "string" ? meta.provider : undefined,
      })
    }
    const ext = mimeToExt(contentType)
    const disposition = preview
      ? "inline"
      : `attachment; filename="motoidea-${id.slice(0, 8)}.${ext}"`

    return new NextResponse(Buffer.from(payload), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": disposition,
        "X-AIGC-Generated": isAiGenerated ? "true" : "false",
        "Cache-Control": storeAsset ? "private, no-store" : "private, max-age=3600",
      },
    })
  } catch (e) {
    return handleError(e)
  }
}
