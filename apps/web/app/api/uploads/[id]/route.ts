import { NextRequest, NextResponse } from "next/server"
import { UPLOAD_MESSAGE } from "@moto/shared"
import { parseUuidParam } from "@moto/domain"
import { findUserAssetRecord } from "@moto/db"
import { fail, handleError } from "@/lib/api-response"
import { readTenantUploadFile } from "@/lib/local-storage"
import { requireSession } from "@/lib/session"

/** GET /api/uploads/[id]：按租户与用户鉴权读取已上传图片（跨租户严格返 404） */
export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const id = parseUuidParam((await context.params).id, UPLOAD_MESSAGE.assetNotFound)
    const session = await requireSession()

    const record = await findUserAssetRecord(session.tenantId, session.user.id, id)
    if (!record) return fail("NOT_FOUND", UPLOAD_MESSAGE.assetNotFound)

    const buf = await readTenantUploadFile(session.tenantId, record.storageKey)
    if (!buf) return fail("NOT_FOUND", UPLOAD_MESSAGE.assetNotFound)

    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": record.mimeType,
        "Cache-Control": "private, max-age=3600",
      },
    })
  } catch (e) {
    return handleError(e)
  }
}
