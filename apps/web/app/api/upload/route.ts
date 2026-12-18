import { randomUUID } from "node:crypto"
import { NextRequest } from "next/server"
import { UPLOAD_MESSAGE } from "@moto/shared"
import { hasGenerateAccess, parseWorkflowId, validateUploadedImage } from "@moto/domain"
import { createUploadedAssetRecord } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { deleteTenantUploadFile, saveTenantUploadFile } from "@/lib/local-storage"
import { requireSession } from "@/lib/session"
import { requireWorkflowAccess } from "@/lib/workflow-access"

/**
 * POST /api/upload（T10）
 * 校验顺序（铁律 ⑧）：参数与魔数/体积(400) → 鉴权(401) → 使用权限(403) → 租户前缀落盘与入库(201)
 */
export async function POST(req: NextRequest) {
  try {
    const form = await req.formData().catch(() => null)
    const file = form?.get("file")
    if (!(file instanceof File)) {
      return fail("INVALID_PARAM", UPLOAD_MESSAGE.fileRequired)
    }

    const arrayBuf = await file.arrayBuffer()
    const buffer = Buffer.from(arrayBuf)
    const validated = validateUploadedImage({
      mimeType: file.type,
      sizeBytes: buffer.byteLength,
      headerBytes: new Uint8Array(buffer.subarray(0, 16)),
    })

    const requestedWorkflow = form?.get("workflowId") ?? null
    if (requestedWorkflow !== null && typeof requestedWorkflow !== "string") return fail("INVALID_PARAM")
    const workflowId = requestedWorkflow === null ? null : parseWorkflowId(requestedWorkflow)
    const session = await requireSession()
    if (workflowId) {
      await requireWorkflowAccess(session, workflowId)
    } else if (!hasGenerateAccess(session.access)) {
      return fail("NO_ACCESS_PERMISSION", UPLOAD_MESSAGE.noUploadPermission)
    }

    const assetId = randomUUID()
    const saved = await saveTenantUploadFile({
      tenantId: session.tenantId,
      assetId,
      ext: validated.ext,
      buffer,
    })

    const url = `/api/uploads/${assetId}`
    const asset = await createUploadedAssetRecord({
      id: assetId,
      tenantId: session.tenantId,
      userId: session.user.id,
      storageKey: saved.storageKey,
      url,
      bytes: saved.bytes,
      sha256: saved.sha256,
      mimeType: validated.mimeType,
      originalName: file.name || null,
      workflowId,
    }).catch(async (error: unknown) => {
      // 入库失败时尽力清理刚写入的对象，并保留原始错误。
      await deleteTenantUploadFile(session.tenantId, saved.storageKey).catch(() => {})
      throw error
    })

    return ok({ asset, url: asset.url }, { status: 201 })
  } catch (e) {
    return handleError(e)
  }
}
