/**
 * 工作流目录脱敏与后台 CRUD 校验（纯函数，T08）。
 *
 * 安全红线（铁律 ②）：
 *   - 公开 DTO（toPublicWorkflowDTO / buildAutomationWorkflowsPayload）使用显式白名单，
 *     物理剔除所有服务端隐藏提示词（systemPrompt / server_prompt）、三段候选池与后台内置参考图。
 *   - 后台 CRUD 校验使用 DAG 环检测与严格参数校验，非法配置在触库前以 400 拒绝。
 */
import {
  ASPECT_RATIOS,
  AppError,
  DEFAULT_ASPECT_RATIO,
  DEFAULT_IMAGE_SIZE,
  IMAGE_SIZES,
  INPUT_SLOT_SOURCE_MODES,
  MAX_GENERATE_COUNT,
  WORKFLOW_MESSAGE,
  WORKFLOW_STATUSES,
  WORKFLOW_STEP_KINDS,
  type AspectRatio,
  type ImageSize,
  type InputSlotSourceMode,
  type WorkflowInputSlot,
  type WorkflowStatus,
  type WorkflowStepKind,
} from "@moto/shared"

const WORKFLOW_ID_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/
const STEP_ID_RE = /^[a-z0-9][a-z0-9_-]{1,79}$/

export interface PublicWorkflowStepSource {
  id: string
  seq: number
  sequenceLabel: string
  title: string
  summary: string | null
  visiblePrompt: string
  hasServerPrompt: boolean
  allowUserPromptInput: boolean
  stepKind: string
  modelId: string
  modelRouteId: string
  aspectRatio: string
  imageSize: string
  generateCount: number
  dependsOn: readonly string[]
  inputSlots?: unknown
  qualityLabel: string | null
  requiresSpecialHandling?: boolean
}

export interface PublicWorkflowSource {
  id: string
  title: string
  subtitle: string | null
  summary: string | null
  coverImage: string | null
  demoVideo: string | null
  status: string
  builtInVersion: string | null
  sortWeight: number
  unlockPricePoints: number
  updatedAt?: Date | string
  steps: readonly PublicWorkflowStepSource[]
}

export interface PublicWorkflowStepDTO {
  id: string
  stepId: string
  seq: number
  sequence: string
  sequenceLabel: string
  title: string
  summary: string | null
  visiblePrompt: string
  hasServerPrompt: boolean
  allowUserPromptInput: boolean
  stepKind: string
  modelId: string
  modelRouteId: string
  aspectRatio: string
  imageSize: string
  generateCount: number
  dependsOn: string[]
  inputSlots: WorkflowInputSlot[]
  qualityLabel: string | null
  requiresSpecialHandling: boolean
}

export interface PublicWorkflowDTO {
  id: string
  title: string
  subtitle: string | null
  summary: string | null
  coverImage: string | null
  demoVideo: string | null
  status: string
  builtInVersion: string | null
  sortWeight: number
  unlockPricePoints: number
  stepCount: number
  steps: PublicWorkflowStepDTO[]
}

export interface AdminWorkflowStepInput {
  id: string
  seq: number
  sequenceLabel: string
  title: string
  summary: string | null
  visiblePrompt: string
  systemPrompt: string | null
  hasServerPrompt: boolean
  allowUserPromptInput: boolean
  stepKind: WorkflowStepKind
  modelId: string
  modelRouteId: string
  aspectRatio: AspectRatio
  imageSize: ImageSize
  generateCount: number
  dependsOn: string[]
  inputSlots: WorkflowInputSlot[]
  hiddenReferenceUrls: string[]
  requiresSpecialHandling: boolean
  qualityLabel: string | null
  instruction: string | null
  sceneCandidates: string[]
  poseCandidates: string[]
  recoveryConfidence: string | null
}

export interface AdminWorkflowCreateInput {
  id: string
  title: string
  subtitle: string | null
  summary: string | null
  coverImage: string | null
  demoVideo: string | null
  status: WorkflowStatus
  builtInVersion: string | null
  sortWeight: number
  unlockPricePoints: number
  steps: AdminWorkflowStepInput[]
}

export interface AdminWorkflowUpdateInput {
  title?: string
  subtitle?: string | null
  summary?: string | null
  coverImage?: string | null
  demoVideo?: string | null
  status?: WorkflowStatus
  builtInVersion?: string | null
  sortWeight?: number
  unlockPricePoints?: number
  steps?: AdminWorkflowStepInput[]
}

export interface AdminWorkflowListQuery {
  status?: WorkflowStatus
  search?: string
}

function asRecord(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new AppError("INVALID_PARAM")
  }
  return raw as Record<string, unknown>
}

function parseOptionalNullableString(raw: unknown, maxLen: number): string | null | undefined {
  if (raw === undefined) return undefined
  if (raw === null) return null
  if (typeof raw !== "string") throw new AppError("INVALID_PARAM")
  const trimmed = raw.trim()
  if (trimmed.length > maxLen) throw new AppError("INVALID_PARAM")
  return trimmed.length === 0 ? null : trimmed
}

function parseStringArray(raw: unknown, maxItems = 50): string[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > maxItems) {
    throw new AppError("INVALID_PARAM")
  }
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== "string") throw new AppError("INVALID_PARAM")
    const trimmed = item.trim()
    if (trimmed) out.push(trimmed)
  }
  return out
}

function isValidReferenceUrl(url: string): boolean {
  if (url.startsWith("/library/")) return true
  try {
    const parsed = new URL(url)
    return parsed.protocol === "http:" || parsed.protocol === "https:"
  } catch {
    return false
  }
}

export function normalizePublicInputSlots(raw: unknown): WorkflowInputSlot[] {
  if (!Array.isArray(raw)) return []
  const slots: WorkflowInputSlot[] = []
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    if (typeof item === "string" && item.trim()) {
      slots.push({
        id: `slot-${i + 1}`,
        label: item.trim(),
        required: true,
        sourceMode: "both",
        allowUserUpload: true,
        allowAssetLibrarySelection: true,
        defaultOutputStepId: null,
      })
      continue
    }
    if (typeof item === "object" && item !== null && !Array.isArray(item)) {
      const obj = item as Record<string, unknown>
      const label = typeof obj.label === "string" ? obj.label.trim() : ""
      if (!label) continue
      const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : `slot-${i + 1}`
      const sourceMode =
        typeof obj.sourceMode === "string" &&
        (INPUT_SLOT_SOURCE_MODES as readonly string[]).includes(obj.sourceMode)
          ? (obj.sourceMode as InputSlotSourceMode)
          : "both"
      slots.push({
        id,
        label,
        ...(typeof obj.helper === "string" && obj.helper.trim() ? { helper: obj.helper.trim() } : {}),
        required: typeof obj.required === "boolean" ? obj.required : true,
        sourceMode,
        allowUserUpload: typeof obj.allowUserUpload === "boolean" ? obj.allowUserUpload : true,
        allowAssetLibrarySelection:
          typeof obj.allowAssetLibrarySelection === "boolean" ? obj.allowAssetLibrarySelection : true,
        ...(typeof obj.defaultOutputStepId === "string"
          ? { defaultOutputStepId: obj.defaultOutputStepId }
          : obj.defaultOutputStepId === null
            ? { defaultOutputStepId: null }
            : {}),
      })
    }
  }
  return slots
}

function parseInputSlotsStrict(raw: unknown): WorkflowInputSlot[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > 12) {
    throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidInputSlots)
  }
  const slots: WorkflowInputSlot[] = []
  const seenIds = new Set<string>()

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    if (typeof item === "string") {
      const label = item.trim()
      if (!label) throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidInputSlots)
      const id = `slot-${i + 1}`
      seenIds.add(id)
      slots.push({
        id,
        label,
        required: true,
        sourceMode: "both",
        allowUserUpload: true,
        allowAssetLibrarySelection: true,
        defaultOutputStepId: null,
      })
      continue
    }
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidInputSlots)
    }
    const obj = item as Record<string, unknown>
    const label = typeof obj.label === "string" ? obj.label.trim() : ""
    if (!label || label.length > 80) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidInputSlots)
    }
    const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : `slot-${i + 1}`
    if (seenIds.has(id) || id.length > 64) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidInputSlots)
    }
    seenIds.add(id)

    const sourceMode = obj.sourceMode ?? "both"
    if (
      typeof sourceMode !== "string" ||
      !(INPUT_SLOT_SOURCE_MODES as readonly string[]).includes(sourceMode)
    ) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidInputSlots)
    }

    const defaultOutputStepId =
      obj.defaultOutputStepId === undefined || obj.defaultOutputStepId === null
        ? null
        : typeof obj.defaultOutputStepId === "string" && obj.defaultOutputStepId.trim()
          ? obj.defaultOutputStepId.trim()
          : null

    slots.push({
      id,
      label,
      ...(typeof obj.helper === "string" && obj.helper.trim() ? { helper: obj.helper.trim() } : {}),
      required: typeof obj.required === "boolean" ? obj.required : true,
      sourceMode: sourceMode as InputSlotSourceMode,
      allowUserUpload: typeof obj.allowUserUpload === "boolean" ? obj.allowUserUpload : true,
      allowAssetLibrarySelection:
        typeof obj.allowAssetLibrarySelection === "boolean" ? obj.allowAssetLibrarySelection : true,
      defaultOutputStepId,
    })
  }
  return slots
}

/** 严格白名单脱敏单个工作流，绝不透出服务端提示词、三段池与后台内置参考图 */
export function toPublicWorkflowDTO(wf: PublicWorkflowSource): PublicWorkflowDTO {
  const steps: PublicWorkflowStepDTO[] = wf.steps.map((s) => ({
    id: s.id,
    stepId: s.id,
    seq: s.seq,
    sequence: s.sequenceLabel,
    sequenceLabel: s.sequenceLabel,
    title: s.title,
    summary: s.summary,
    visiblePrompt: s.visiblePrompt,
    hasServerPrompt: Boolean(s.hasServerPrompt),
    allowUserPromptInput: Boolean(s.allowUserPromptInput),
    stepKind: s.stepKind,
    modelId: s.modelId,
    modelRouteId: s.modelRouteId,
    aspectRatio: s.aspectRatio,
    imageSize: s.imageSize,
    generateCount: s.generateCount,
    dependsOn: [...s.dependsOn],
    inputSlots: normalizePublicInputSlots(s.inputSlots),
    qualityLabel: s.qualityLabel,
    requiresSpecialHandling: Boolean(s.requiresSpecialHandling),
  }))

  return {
    id: wf.id,
    title: wf.title,
    subtitle: wf.subtitle,
    summary: wf.summary,
    coverImage: wf.coverImage,
    demoVideo: wf.demoVideo,
    status: wf.status,
    builtInVersion: wf.builtInVersion,
    sortWeight: wf.sortWeight,
    unlockPricePoints: wf.unlockPricePoints,
    stepCount: steps.length,
    steps,
  }
}

/** 生成目录版本串（对齐 api-contracts.md §3） */
export function buildCatalogRevision(workflows: readonly PublicWorkflowSource[]): string {
  return workflows
    .map((wf) => `${wf.id}:${wf.steps.length}:${wf.builtInVersion ?? "custom"}`)
    .join(" | ")
}

/** 构建 GET /api/automation-workflows 公开响应载荷 */
export function buildAutomationWorkflowsPayload(
  workflows: readonly PublicWorkflowSource[],
  authenticated: boolean,
  now: Date = new Date(),
) {
  const sanitized = workflows.map(toPublicWorkflowDTO)
  const latestMs = workflows.reduce((max, wf) => {
    const ms = wf.updatedAt ? new Date(wf.updatedAt).getTime() : 0
    return Number.isFinite(ms) && ms > max ? ms : max
  }, 0)
  const versionDate = latestMs > 0 ? new Date(latestMs) : now
  const runtimeVersion = versionDate.toISOString().replace(/[-:TZ.]/g, "").slice(0, 14)

  return {
    authenticated,
    catalogRevision: buildCatalogRevision(workflows),
    runtimeVersion,
    total: sanitized.length,
    workflows: sanitized,
  }
}

export function parseWorkflowId(raw: string | undefined): string {
  if (!raw || !WORKFLOW_ID_RE.test(raw)) {
    throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidWorkflowId)
  }
  return raw
}

export function parseAdminWorkflowListQuery(params: {
  status?: string | null
  search?: string | null
}): AdminWorkflowListQuery {
  const out: AdminWorkflowListQuery = {}
  if (params.status) {
    if (!(WORKFLOW_STATUSES as readonly string[]).includes(params.status)) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidStatus)
    }
    out.status = params.status as WorkflowStatus
  }
  if (params.search && params.search.trim()) {
    const q = params.search.trim()
    if (q.length > 80) throw new AppError("INVALID_PARAM")
    out.search = q
  }
  return out
}

/** 校验步骤列表及 DAG 无环性 */
export function assertValidStepsDAG(steps: readonly AdminWorkflowStepInput[]): void {
  const idSet = new Set<string>()
  const seqSet = new Set<number>()
  const adj = new Map<string, string[]>()

  for (const s of steps) {
    if (idSet.has(s.id)) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.duplicateStepId)
    }
    if (seqSet.has(s.seq)) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.duplicateStepSeq)
    }
    idSet.add(s.id)
    seqSet.add(s.seq)
  }

  for (const s of steps) {
    for (const dep of s.dependsOn) {
      if (dep === s.id || !idSet.has(dep)) {
        throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidDependency)
      }
    }
    adj.set(s.id, s.dependsOn)
  }

  // 三色 DFS 环检测（0 未访问，1 访问中，2 已完成）
  const color = new Map<string, 0 | 1 | 2>()
  const visit = (node: string) => {
    color.set(node, 1)
    for (const dep of adj.get(node) ?? []) {
      const state = color.get(dep) ?? 0
      if (state === 1) {
        throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.cyclicDependency)
      }
      if (state === 0) visit(dep)
    }
    color.set(node, 2)
  }

  for (const s of steps) {
    if ((color.get(s.id) ?? 0) === 0) visit(s.id)
  }
}

function parseAdminSteps(raw: unknown): AdminWorkflowStepInput[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 30) {
    throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.stepsRequired)
  }

  const steps: AdminWorkflowStepInput[] = raw.map((item, idx) => {
    const obj = asRecord(item)
    const id = typeof obj.id === "string" ? obj.id.trim() : ""
    if (!STEP_ID_RE.test(id)) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidStepId)
    }

    const seq = obj.seq === undefined ? idx + 1 : obj.seq
    if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 1 || seq > 100) {
      throw new AppError("INVALID_PARAM")
    }

    const title = typeof obj.title === "string" ? obj.title.trim() : ""
    if (!title || title.length > 80) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.stepTitleRequired)
    }

    const sequenceLabel =
      typeof obj.sequenceLabel === "string" && obj.sequenceLabel.trim()
        ? obj.sequenceLabel.trim()
        : `STEP ${seq}`

    const stepKindRaw = obj.stepKind ?? "generate"
    if (
      typeof stepKindRaw !== "string" ||
      !(WORKFLOW_STEP_KINDS as readonly string[]).includes(stepKindRaw)
    ) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidStepKind)
    }
    const stepKind = stepKindRaw as WorkflowStepKind

    const visiblePrompt = typeof obj.visiblePrompt === "string" ? obj.visiblePrompt : ""
    const modelId =
      typeof obj.modelId === "string" && obj.modelId.trim()
        ? obj.modelId.trim()
        : stepKind === "manual"
          ? "manual"
          : ""
    const modelRouteId =
      typeof obj.modelRouteId === "string" && obj.modelRouteId.trim()
        ? obj.modelRouteId.trim()
        : stepKind === "manual"
          ? "manual"
          : ""
    if (!modelId || !modelRouteId) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidStepModel)
    }

    const aspectRatioRaw = obj.aspectRatio ?? DEFAULT_ASPECT_RATIO
    if (
      typeof aspectRatioRaw !== "string" ||
      !(ASPECT_RATIOS as readonly string[]).includes(aspectRatioRaw)
    ) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidStepAspectRatio)
    }

    const imageSizeRaw = obj.imageSize ?? DEFAULT_IMAGE_SIZE
    if (typeof imageSizeRaw !== "string" || !(imageSizeRaw in IMAGE_SIZES)) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidStepImageSize)
    }

    const generateCount = obj.generateCount ?? 1
    if (
      typeof generateCount !== "number" ||
      !Number.isInteger(generateCount) ||
      generateCount < 1 ||
      generateCount > MAX_GENERATE_COUNT
    ) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidStepGenerateCount)
    }

    const dependsOn = parseStringArray(obj.dependsOn, 20)
    const inputSlots = parseInputSlotsStrict(obj.inputSlots)
    const hiddenReferenceUrls = parseStringArray(obj.hiddenReferenceUrls, 10)
    for (const url of hiddenReferenceUrls) {
      if (!isValidReferenceUrl(url)) {
        throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidHiddenRefUrl)
      }
    }

    const systemPrompt = parseOptionalNullableString(obj.systemPrompt, 20_000) ?? null
    const instruction = parseOptionalNullableString(obj.instruction, 20_000) ?? null
    const sceneCandidates = parseStringArray(obj.sceneCandidates, 50)
    const poseCandidates = parseStringArray(obj.poseCandidates, 50)
    const recoveryConfidence = parseOptionalNullableString(obj.recoveryConfidence, 40) ?? null

    const hasServerPrompt =
      typeof obj.hasServerPrompt === "boolean"
        ? obj.hasServerPrompt
        : Boolean(
            systemPrompt || instruction || sceneCandidates.length > 0 || poseCandidates.length > 0,
          )

    return {
      id,
      seq,
      sequenceLabel,
      title,
      summary: parseOptionalNullableString(obj.summary, 400) ?? null,
      visiblePrompt,
      systemPrompt,
      hasServerPrompt,
      allowUserPromptInput: Boolean(obj.allowUserPromptInput),
      stepKind,
      modelId,
      modelRouteId,
      aspectRatio: aspectRatioRaw as AspectRatio,
      imageSize: imageSizeRaw as ImageSize,
      generateCount,
      dependsOn,
      inputSlots,
      hiddenReferenceUrls,
      requiresSpecialHandling: Boolean(obj.requiresSpecialHandling),
      qualityLabel: parseOptionalNullableString(obj.qualityLabel, 120) ?? null,
      instruction,
      sceneCandidates,
      poseCandidates,
      recoveryConfidence,
    }
  })

  assertValidStepsDAG(steps)
  return steps
}

export function parseAdminWorkflowCreateInput(raw: unknown): AdminWorkflowCreateInput {
  const obj = asRecord(raw)
  const id = parseWorkflowId(typeof obj.id === "string" ? obj.id.trim() : undefined)

  const title = typeof obj.title === "string" ? obj.title.trim() : ""
  if (!title || title.length > 80) {
    throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.titleRequired)
  }

  const statusRaw = obj.status ?? "published"
  if (
    typeof statusRaw !== "string" ||
    !(WORKFLOW_STATUSES as readonly string[]).includes(statusRaw)
  ) {
    throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidStatus)
  }

  const sortWeight = obj.sortWeight ?? 0
  if (typeof sortWeight !== "number" || !Number.isInteger(sortWeight)) {
    throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidSortWeight)
  }

  const unlockPricePoints = obj.unlockPricePoints ?? 0
  if (
    typeof unlockPricePoints !== "number" ||
    !Number.isInteger(unlockPricePoints) ||
    unlockPricePoints < 0
  ) {
    throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidUnlockPrice)
  }

  const steps = parseAdminSteps(obj.steps)

  return {
    id,
    title,
    subtitle: parseOptionalNullableString(obj.subtitle, 120) ?? null,
    summary: parseOptionalNullableString(obj.summary, 600) ?? null,
    coverImage: parseOptionalNullableString(obj.coverImage, 500) ?? null,
    demoVideo: parseOptionalNullableString(obj.demoVideo, 500) ?? null,
    status: statusRaw as WorkflowStatus,
    builtInVersion: parseOptionalNullableString(obj.builtInVersion, 120) ?? null,
    sortWeight,
    unlockPricePoints,
    steps,
  }
}

export function parseAdminWorkflowUpdateInput(raw: unknown): AdminWorkflowUpdateInput {
  const obj = asRecord(raw)
  const patch: AdminWorkflowUpdateInput = {}

  if ("title" in obj) {
    const title = typeof obj.title === "string" ? obj.title.trim() : ""
    if (!title || title.length > 80) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.titleRequired)
    }
    patch.title = title
  }
  if ("subtitle" in obj) patch.subtitle = parseOptionalNullableString(obj.subtitle, 120) ?? null
  if ("summary" in obj) patch.summary = parseOptionalNullableString(obj.summary, 600) ?? null
  if ("coverImage" in obj) patch.coverImage = parseOptionalNullableString(obj.coverImage, 500) ?? null
  if ("demoVideo" in obj) patch.demoVideo = parseOptionalNullableString(obj.demoVideo, 500) ?? null
  if ("builtInVersion" in obj) {
    patch.builtInVersion = parseOptionalNullableString(obj.builtInVersion, 120) ?? null
  }
  if ("status" in obj) {
    if (
      typeof obj.status !== "string" ||
      !(WORKFLOW_STATUSES as readonly string[]).includes(obj.status)
    ) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidStatus)
    }
    patch.status = obj.status as WorkflowStatus
  }
  if ("sortWeight" in obj) {
    if (typeof obj.sortWeight !== "number" || !Number.isInteger(obj.sortWeight)) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidSortWeight)
    }
    patch.sortWeight = obj.sortWeight
  }
  if ("unlockPricePoints" in obj) {
    if (
      typeof obj.unlockPricePoints !== "number" ||
      !Number.isInteger(obj.unlockPricePoints) ||
      obj.unlockPricePoints < 0
    ) {
      throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidUnlockPrice)
    }
    patch.unlockPricePoints = obj.unlockPricePoints
  }
  if ("steps" in obj) {
    patch.steps = parseAdminSteps(obj.steps)
  }

  if (Object.keys(patch).length === 0) {
    throw new AppError("INVALID_PARAM")
  }
  return patch
}
