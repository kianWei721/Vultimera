/**
 * /api/bootstrap 按 view 裁剪与安全脱敏（纯函数，T04）。
 *
 * 规则：
 *   - 未登录：只返回公开常量（pricing + 基础 constants），绝不返回模型线路明细、模板、快照、工作流定义
 *   - 已登录按 view 裁剪：
 *       minimal  → 仅 currentUser + pricing + 基础 constants + snapshot: null
 *       assets   → 含资产库分类与 assets/batches 快照，不下发 models/workflows
 *       generate → 含脱敏后的 models（强制剔除任何成本字段）与 generate 快照，不下发 workflows
 *       full     → 含脱敏后的 models + snapshot + 公开工作流摘要（强制剔除服务端提示词与候选池）
 */
import {
  ASPECT_RATIOS,
  ASSET_CATEGORY,
  BOOTSTRAP_VIEWS,
  DEFAULT_ASPECT_RATIO,
  DEFAULT_IMAGE_SIZE,
  DEFAULT_MODEL_CATALOG,
  DEFAULT_MODEL_ID,
  DEFAULT_IMAGE_POINTS,
  DEFAULT_VIDEO_POINTS,
  IMAGE_SIZE_OPTIONS,
  MAX_GENERATE_COUNT,
  MAX_PINNED_WORKFLOWS,
  MAX_UPLOAD_BYTES,
  POINTS_PER_CNY,
  RECHARGE_PLANS,
  STEP_STATUS,
  TASK_STATUS,
  type BootstrapView,
  type ImageSize,
  type PublicModelOption,
  type PublicModelRoute,
  type SessionUser,
} from "@moto/shared"
import { DEFAULT_PROMPT_TEMPLATES } from "./prompt-templates"
import type { PublicGenerateTemplate } from "./generate-template"

export interface RawPublicRouteRow {
  id: string
  modelId: string
  label: string
  capabilities: unknown
  pricePoints: number
  priceOverride: unknown
}

function parsePriceOverride(raw: unknown, fallback: number): Record<ImageSize, number> {
  const obj = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {}
  const pick = (k: ImageSize) => {
    const v = obj[k]
    return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback
  }
  return { "1K": pick("1K"), "2K": pick("2K"), "4K": pick("4K") }
}

function parseMaxRef(raw: unknown, fallback = 6): number {
  const obj = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {}
  const v = obj.maxRef
  return typeof v === "number" && Number.isInteger(v) && v > 0 ? v : fallback
}

/** 将数据库查出的 model_routes 公开行按 modelId 分组为前端目录（空表回落 DEFAULT_MODEL_CATALOG） */
export function buildModelCatalogFromRoutes(rows: readonly RawPublicRouteRow[]): PublicModelOption[] {
  if (rows.length === 0) return sanitizeModelsForClient(DEFAULT_MODEL_CATALOG)

  const defaultMeta = new Map(DEFAULT_MODEL_CATALOG.map((m) => [m.id, m]))
  const grouped = new Map<string, PublicModelOption>()

  for (const row of rows) {
    const meta = defaultMeta.get(row.modelId)
    const route: PublicModelRoute = {
      id: row.id,
      label: row.label,
      pricePoints: row.pricePoints,
      priceOverride: parsePriceOverride(row.priceOverride, row.pricePoints),
      maxRef: parseMaxRef(row.capabilities, meta?.routes[0]?.maxRef ?? 6),
    }
    const existing = grouped.get(row.modelId)
    if (existing) {
      grouped.set(row.modelId, { ...existing, routes: [...existing.routes, route] })
    } else {
      grouped.set(row.modelId, {
        id: row.modelId,
        label: meta?.label ?? row.label,
        defaultAspectRatio: meta?.defaultAspectRatio ?? DEFAULT_ASPECT_RATIO,
        defaultImageSize: meta?.defaultImageSize ?? DEFAULT_IMAGE_SIZE,
        routes: [route],
      })
    }
  }
  return sanitizeModelsForClient([...grouped.values()])
}

export interface PublicWorkflowStepSummary {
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
  dependsOn: string[]
  qualityLabel: string | null
}

export interface PublicWorkflowSummary {
  id: string
  title: string
  subtitle: string | null
  summary: string | null
  coverImage: string | null
  demoVideo: string | null
  sortWeight: number
  unlockPricePoints: number
  steps: PublicWorkflowStepSummary[]
}

export interface BootstrapSnapshot {
  canvases?: unknown[]
  tasks?: unknown[]
  assets: unknown[]
  batches: unknown[]
}

export function parseBootstrapView(raw: string | null | undefined): BootstrapView | null {
  if (!raw) return "full"
  return (BOOTSTRAP_VIEWS as readonly string[]).includes(raw) ? (raw as BootstrapView) : null
}

/** 显式白名单拷贝模型线路，确保 costPerImage / provider 密钥等敏感字段物理不可达 */
export function sanitizeModelsForClient(models: readonly PublicModelOption[]): PublicModelOption[] {
  return models.map((m) => ({
    id: m.id,
    label: m.label,
    defaultAspectRatio: m.defaultAspectRatio,
    defaultImageSize: m.defaultImageSize,
    routes: m.routes.map(
      (r): PublicModelRoute => ({
        id: r.id,
        label: r.label,
        pricePoints: r.pricePoints,
        priceOverride: {
          "1K": r.priceOverride["1K"],
          "2K": r.priceOverride["2K"],
          "4K": r.priceOverride["4K"],
        },
        maxRef: r.maxRef,
      }),
    ),
  }))
}

/** 显式白名单拷贝工作流与步骤，确保服务端提示词与三段候选池物理不可达 */
export function sanitizeWorkflowsForClient(workflows: readonly PublicWorkflowSummary[]): PublicWorkflowSummary[] {
  return workflows.map((wf) => ({
    id: wf.id,
    title: wf.title,
    subtitle: wf.subtitle,
    summary: wf.summary,
    coverImage: wf.coverImage,
    demoVideo: wf.demoVideo,
    sortWeight: wf.sortWeight,
    unlockPricePoints: wf.unlockPricePoints,
    steps: wf.steps.map((s) => ({
      id: s.id,
      seq: s.seq,
      sequenceLabel: s.sequenceLabel,
      title: s.title,
      summary: s.summary,
      visiblePrompt: s.visiblePrompt,
      hasServerPrompt: s.hasServerPrompt,
      allowUserPromptInput: s.allowUserPromptInput,
      stepKind: s.stepKind,
      modelId: s.modelId,
      modelRouteId: s.modelRouteId,
      aspectRatio: s.aspectRatio,
      imageSize: s.imageSize,
      generateCount: s.generateCount,
      dependsOn: [...s.dependsOn],
      qualityLabel: s.qualityLabel,
    })),
  }))
}

export interface BuildBootstrapInput {
  view: BootstrapView
  user: SessionUser | null
  models?: readonly PublicModelOption[]
  workflows?: readonly PublicWorkflowSummary[]
  /** 数据库里的模板（T29b，DB 层已用白名单 select 脱敏）；为空时回退内置预设 */
  templates?: readonly PublicGenerateTemplate[]
  snapshot?: Partial<BootstrapSnapshot>
}

export function buildBootstrapPayload(input: BuildBootstrapInput) {
  const pricing = {
    pointsPerCny: POINTS_PER_CNY,
    imagePricePoints: DEFAULT_IMAGE_POINTS,
    videoPricePoints: DEFAULT_VIDEO_POINTS,
  }

  const publicConstants = {
    aspectRatios: ASPECT_RATIOS,
    imageSizes: IMAGE_SIZE_OPTIONS,
    rechargePlans: RECHARGE_PLANS,
    maxPinnedWorkflows: MAX_PINNED_WORKFLOWS,
    maxUploadBytes: MAX_UPLOAD_BYTES,
    maxGenerateCount: MAX_GENERATE_COUNT,
    taskStatuses: TASK_STATUS,
    stepStatuses: STEP_STATUS,
  }

  // 未登录严格裁剪：只给公开常量，不吐模型线路/模板/工作流定义/快照
  if (!input.user) {
    return {
      view: input.view,
      currentUser: null,
      pricing,
      constants: publicConstants,
    }
  }

  if (input.view === "minimal") {
    return {
      view: input.view,
      currentUser: input.user,
      pricing,
      constants: publicConstants,
      snapshot: null,
    }
  }

  if (input.view === "assets") {
    return {
      view: input.view,
      currentUser: input.user,
      pricing,
      constants: {
        ...publicConstants,
        assetCategories: ASSET_CATEGORY,
      },
      snapshot: {
        assets: input.snapshot?.assets ?? [],
        batches: input.snapshot?.batches ?? [],
      },
    }
  }

  const safeModels = sanitizeModelsForClient(
    input.models && input.models.length > 0 ? input.models : DEFAULT_MODEL_CATALOG,
  )

  const generateConstants = {
    ...publicConstants,
    defaultModelId: DEFAULT_MODEL_ID,
    defaultAspectRatio: DEFAULT_ASPECT_RATIO,
    defaultImageSize: DEFAULT_IMAGE_SIZE,
    models: safeModels,
    templates: resolveTemplateConstants(input.templates),
    assetCategories: ASSET_CATEGORY,
  }

  const fullSnapshot: BootstrapSnapshot = {
    canvases: input.snapshot?.canvases ?? [],
    tasks: input.snapshot?.tasks ?? [],
    assets: input.snapshot?.assets ?? [],
    batches: input.snapshot?.batches ?? [],
  }

  if (input.view === "generate") {
    return {
      view: input.view,
      currentUser: input.user,
      pricing,
      constants: generateConstants,
      snapshot: fullSnapshot,
    }
  }

  return {
    view: input.view,
    currentUser: input.user,
    pricing,
    constants: generateConstants,
    snapshot: fullSnapshot,
    workflows: sanitizeWorkflowsForClient(input.workflows ?? []),
  }
}

/**
 * 模板下发：
 *   1) 有 DB 数据 → 用 DB（脱敏后下发，无 systemPrompt / 无候选正文）
 *   2) 没有 → 回退内置 16 条预设（离线/首次启动不至于空）
 */
function resolveTemplateConstants(
  fromDb?: readonly PublicGenerateTemplate[],
): PublicGenerateTemplate[] {
  // DB 查询层已排除 system_prompt / 候选正文（template-store 的显式 select），此处直接透传
  if (fromDb && fromDb.length > 0) return [...fromDb]
  return DEFAULT_PROMPT_TEMPLATES.map((t) => ({
    id: t.id,
    name: t.label,
    summary: t.prompt,
    recommendedModel: null,
    recommendedAspectRatio: t.aspectRatio,
    recommendedImageSize: "2K",
    referenceImageSlots: 0,
    requiredReferenceImages: 0,
    hideSystemPrompt: true,
    requiresReferenceImage: false,
    allowUserPromptInput: true,
    lockModel: false,
    lockAspectRatio: false,
    lockImageSize: false,
    promptPlaceholder: null,
    coverImage: null,
    prompts: [],
  }))
}
