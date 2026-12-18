/**
 * 工作流运行态 API 校验与 DTO 装配（T09）。
 * 与零依赖的 workflow-engine.ts 分离，保留 verify-domain.mjs 无包运行能力。
 */
import {
  ALLOWED_IMAGE_MIME_TYPES,
  ASPECT_RATIOS,
  AppError,
  GENERATE_MESSAGE,
  MAX_PINNED_WORKFLOWS,
  MAX_UPLOAD_BYTES,
  UPLOAD_MESSAGE,
  WORKFLOW_MESSAGE,
  WORKFLOW_RUN_MESSAGE,
  type AllowedImageMimeType,
  type AspectRatio,
  type StepRuntimeState,
  type WorkflowRunDTO,
} from "@moto/shared"
import {
  currentStep,
  isWorkflowComplete,
  parseStoredRuntimeStates,
  resolveAllLockedReferences,
  resolveRuntimeStepStates,
  type WorkflowStepDAGNode,
} from "./workflow-engine"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STEP_ID_RE = /^[a-z0-9][a-z0-9_-]{1,79}$/

export interface StepReferenceItemInput {
  slotId?: string
  url: string
  assetId?: string
}

export interface WorkflowStepGenerateInput {
  prompt: string
  candidatePromptIds: string[]
  referenceUrls: string[]
  references: StepReferenceItemInput[]
  aspectRatio?: AspectRatio
  workflowRunId?: string
  workflowRunTitle?: string
  complianceConsent: true
  idemKey?: string
}

export interface WorkflowStepConfirmInput {
  workflowRunId: string
  assetId?: string
  assetUrl?: string
}

export interface WorkflowCompleteInput {
  title: string
}

function asRecord(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new AppError("INVALID_PARAM")
  }
  return raw as Record<string, unknown>
}

function isValidUrl(url: string): boolean {
  if (url.startsWith("/library/") || url.startsWith("/api/uploads/")) return true
  try {
    const u = new URL(url)
    return u.protocol === "http:" || u.protocol === "https:"
  } catch {
    return false
  }
}

export function parseUuidParam(raw: string | undefined, message: string = WORKFLOW_RUN_MESSAGE.invalidRunId): string {
  if (!raw || !UUID_RE.test(raw)) {
    throw new AppError("INVALID_PARAM", message)
  }
  return raw
}

export function parseStepIdParam(raw: string | undefined): string {
  if (!raw || !STEP_ID_RE.test(raw)) {
    throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidStepId)
  }
  return raw
}

export function parseWorkflowStepGenerateInput(raw: unknown): WorkflowStepGenerateInput {
  const obj = asRecord(raw)

  if (obj.complianceConsent !== true) {
    throw new AppError("INVALID_PARAM", GENERATE_MESSAGE.complianceRequired)
  }

  const prompt = typeof obj.prompt === "string" ? obj.prompt.trim() : ""
  if (prompt.length > 2000) {
    throw new AppError("INVALID_PARAM")
  }

  let aspectRatio: AspectRatio | undefined
  if (obj.aspectRatio !== undefined && obj.aspectRatio !== null && obj.aspectRatio !== "") {
    if (
      typeof obj.aspectRatio !== "string" ||
      !(ASPECT_RATIOS as readonly string[]).includes(obj.aspectRatio)
    ) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidStepAspectRatio)
    }
    aspectRatio = obj.aspectRatio as AspectRatio
  }

  const candidatePromptIds: string[] = []
  if (Array.isArray(obj.candidatePromptIds)) {
    for (const id of obj.candidatePromptIds) {
      if (typeof id === "string" && id.trim()) candidatePromptIds.push(id.trim())
    }
  }

  const references: StepReferenceItemInput[] = []
  const referenceUrls: string[] = []
  const seenUrls = new Set<string>()

  if (Array.isArray(obj.references)) {
    for (const item of obj.references) {
      if (typeof item !== "object" || item === null) continue
      const r = item as Record<string, unknown>
      const url = typeof r.url === "string" ? r.url.trim() : ""
      if (!url) continue
      if (!isValidUrl(url)) throw new AppError("INVALID_PARAM", GENERATE_MESSAGE.invalidRefUrl)
      references.push({
        slotId: typeof r.slotId === "string" ? r.slotId : undefined,
        url,
        assetId: typeof r.assetId === "string" ? r.assetId : undefined,
      })
      if (!seenUrls.has(url)) {
        seenUrls.add(url)
        referenceUrls.push(url)
      }
    }
  }

  if (Array.isArray(obj.referenceUrls)) {
    for (const item of obj.referenceUrls) {
      if (typeof item !== "string") throw new AppError("INVALID_PARAM", GENERATE_MESSAGE.invalidRefUrl)
      const url = item.trim()
      if (!url) continue
      if (!isValidUrl(url)) throw new AppError("INVALID_PARAM", GENERATE_MESSAGE.invalidRefUrl)
      if (!seenUrls.has(url)) {
        seenUrls.add(url)
        referenceUrls.push(url)
      }
    }
  }

  if (referenceUrls.length > 6) {
    throw new AppError("INVALID_PARAM", GENERATE_MESSAGE.refLimitExceeded)
  }

  let workflowRunId: string | undefined
  if (obj.workflowRunId !== undefined && obj.workflowRunId !== null && obj.workflowRunId !== "") {
    workflowRunId = parseUuidParam(
      typeof obj.workflowRunId === "string" ? obj.workflowRunId.trim() : undefined,
    )
  }

  const workflowRunTitle =
    typeof obj.workflowRunTitle === "string" && obj.workflowRunTitle.trim()
      ? obj.workflowRunTitle.trim().slice(0, 60)
      : undefined

  const idemKey =
    typeof obj.idemKey === "string" && obj.idemKey.trim()
      ? obj.idemKey.trim().slice(0, 128)
      : undefined

  return {
    prompt,
    candidatePromptIds,
    referenceUrls,
    references,
    aspectRatio,
    workflowRunId,
    workflowRunTitle,
    complianceConsent: true,
    idemKey,
  }
}

export function parseWorkflowStepConfirmInput(raw: unknown): WorkflowStepConfirmInput {
  const obj = asRecord(raw)
  const workflowRunId = parseUuidParam(
    typeof obj.workflowRunId === "string" ? obj.workflowRunId.trim() : undefined,
  )
  const assetId =
    typeof obj.assetId === "string" && obj.assetId.trim() ? obj.assetId.trim() : undefined
  const assetUrl =
    typeof obj.assetUrl === "string" && obj.assetUrl.trim() ? obj.assetUrl.trim() : undefined

  return { workflowRunId, assetId, assetUrl }
}

export function parseWorkflowCompleteInput(raw: unknown): WorkflowCompleteInput {
  const obj = asRecord(raw)
  const title = typeof obj.title === "string" ? obj.title.trim() : ""
  if (!title || title.length > 60) {
    throw new AppError("INVALID_PARAM", WORKFLOW_RUN_MESSAGE.invalidRunTitle)
  }
  return { title }
}

export interface ManualReferenceInput {
  workflowRunId: string
  slotId?: string
  url?: string
  assetId?: string
}

/** 校验 POST /api/automation-workflows/[id]/steps/[stepId]/manual-reference 请求体（T10） */
export function parseManualReferenceInput(raw: unknown): ManualReferenceInput {
  const obj = asRecord(raw)
  const workflowRunId = parseUuidParam(
    typeof obj.workflowRunId === "string" ? obj.workflowRunId.trim() : undefined,
  )

  const slotId =
    typeof obj.slotId === "string" && obj.slotId.trim()
      ? obj.slotId.trim().slice(0, 64)
      : undefined

  let assetId: string | undefined
  if (obj.assetId !== undefined && obj.assetId !== null && obj.assetId !== "") {
    assetId = parseUuidParam(
      typeof obj.assetId === "string" ? obj.assetId.trim() : undefined,
      UPLOAD_MESSAGE.assetNotFound,
    )
  }

  let url: string | undefined
  if (obj.url !== undefined && obj.url !== null && obj.url !== "") {
    if (typeof obj.url !== "string" || !isValidUrl(obj.url.trim())) {
      throw new AppError("INVALID_PARAM", GENERATE_MESSAGE.invalidRefUrl)
    }
    url = obj.url.trim()
  }

  if (!assetId && !url) {
    throw new AppError("INVALID_PARAM", UPLOAD_MESSAGE.sourceRequired)
  }

  return { workflowRunId, slotId, url, assetId }
}

export interface ValidatedUploadImage {
  mimeType: AllowedImageMimeType
  ext: "png" | "jpg" | "webp"
}

/** 校验上传图片的大小（≤15MB）、MIME 白名单与二进制魔数（防伪造扩展名） */
export function validateUploadedImage(input: {
  mimeType: string
  sizeBytes: number
  headerBytes: Uint8Array
}): ValidatedUploadImage {
  if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
    throw new AppError("INVALID_PARAM", UPLOAD_MESSAGE.fileRequired)
  }
  if (input.sizeBytes > MAX_UPLOAD_BYTES) {
    throw new AppError("INVALID_PARAM", UPLOAD_MESSAGE.fileTooLarge)
  }

  const normalizedMime = input.mimeType.toLowerCase().trim()
  if (!(ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(normalizedMime)) {
    throw new AppError("INVALID_PARAM", UPLOAD_MESSAGE.invalidImageType)
  }

  const b = input.headerBytes
  const isPng =
    b.length >= 8 &&
    b[0] === 0x89 &&
    b[1] === 0x50 &&
    b[2] === 0x4e &&
    b[3] === 0x47 &&
    b[4] === 0x0d &&
    b[5] === 0x0a &&
    b[6] === 0x1a &&
    b[7] === 0x0a
  const isJpeg = b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
  const isWebp =
    b.length >= 12 &&
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50

  if (normalizedMime === "image/png" && isPng) return { mimeType: "image/png", ext: "png" }
  if (normalizedMime === "image/jpeg" && isJpeg) return { mimeType: "image/jpeg", ext: "jpg" }
  if (normalizedMime === "image/webp" && isWebp) return { mimeType: "image/webp", ext: "webp" }

  throw new AppError("INVALID_PARAM", UPLOAD_MESSAGE.invalidImageType)
}

/**
 * 置顶常用工作流校验。
 */
export function validateWorkflowPins(
  raw: unknown,
  validPublishedIds: ReadonlySet<string>,
): string[] {
  const obj = asRecord(raw)
  if (!Array.isArray(obj.workflowIds)) {
    throw new AppError("INVALID_PARAM")
  }
  const deduped: string[] = []
  const seen = new Set<string>()
  for (const item of obj.workflowIds) {
    if (typeof item !== "string") throw new AppError("INVALID_PARAM")
    const id = item.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    deduped.push(id)
  }
  if (deduped.length > MAX_PINNED_WORKFLOWS) {
    throw new AppError("PIN_LIMIT_EXCEEDED")
  }
  for (const id of deduped) {
    if (!validPublishedIds.has(id)) {
      throw new AppError("INVALID_PARAM", WORKFLOW_RUN_MESSAGE.pinInvalidWorkflow)
    }
  }
  return deduped
}

export function buildWorkflowRunDTO(
  run: {
    id: string
    workflowId: string
    title: string | null
    status: string
    currentStepId: string | null
    startedAt: Date
    finishedAt: Date | null
    stepStates: unknown
  },
  steps: readonly WorkflowStepDAGNode[],
): WorkflowRunDTO {
  const stored = parseStoredRuntimeStates(run.stepStates)
  const resolved: StepRuntimeState[] = resolveRuntimeStepStates(steps, stored)
  const active = currentStep(resolved)
  const complete = isWorkflowComplete(resolved)

  return {
    id: run.id,
    workflowId: run.workflowId,
    title: run.title,
    status: run.status === "completed" ? "completed" : "running",
    currentStepId: active?.stepId ?? run.currentStepId ?? null,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
    stepStates: resolved,
    lockedReferencesByStep: resolveAllLockedReferences(steps, resolved),
    complete,
  }
}
