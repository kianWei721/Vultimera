/**
 * 生成模板的领域逻辑（T29b）。
 *
 * 纯函数，可单测。三件事：
 *   1) 把服务端记录脱敏成公开 DTO（剔除 systemPrompt 与候选正文）
 *   2) 校验用户在模板下的选择是否合法（锁模型/比例/尺寸、槽位数量、候选 id）
 *   3) 按铁律 ① 组装最终提示词：主指令 → 候选 → 用户补充
 */
import { TEMPLATE_MESSAGE } from "@moto/shared"

export interface TemplatePromptOption {
  id: string
  label: string
}

export interface ServerGenerateTemplate {
  id: string
  name: string
  summary: string
  systemPrompt: string | null
  recommendedModel: string | null
  recommendedAspectRatio: string
  recommendedImageSize: string
  referenceImageSlots: number
  requiredReferenceImages: number
  hideSystemPrompt: boolean
  requiresReferenceImage: boolean
  allowUserPromptInput: boolean
  lockModel: boolean
  lockAspectRatio: boolean
  lockImageSize: boolean
  promptPlaceholder: string | null
  coverImage: string | null
  prompts: (TemplatePromptOption & { prompt: string })[]
}

/** 前端可见的模板（无 systemPrompt、候选只有 id/label） */
export interface PublicGenerateTemplate {
  id: string
  name: string
  summary: string
  recommendedModel: string | null
  recommendedAspectRatio: string
  recommendedImageSize: string
  referenceImageSlots: number
  requiredReferenceImages: number
  hideSystemPrompt: boolean
  requiresReferenceImage: boolean
  allowUserPromptInput: boolean
  lockModel: boolean
  lockAspectRatio: boolean
  lockImageSize: boolean
  promptPlaceholder: string | null
  coverImage: string | null
  prompts: TemplatePromptOption[]
}

export function toPublicGenerateTemplate(t: ServerGenerateTemplate): PublicGenerateTemplate {
  return {
    id: t.id,
    name: t.name,
    summary: t.summary,
    recommendedModel: t.recommendedModel,
    recommendedAspectRatio: t.recommendedAspectRatio,
    recommendedImageSize: t.recommendedImageSize,
    referenceImageSlots: t.referenceImageSlots,
    requiredReferenceImages: t.requiredReferenceImages,
    hideSystemPrompt: t.hideSystemPrompt,
    requiresReferenceImage: t.requiresReferenceImage,
    allowUserPromptInput: t.allowUserPromptInput,
    lockModel: t.lockModel,
    lockAspectRatio: t.lockAspectRatio,
    lockImageSize: t.lockImageSize,
    promptPlaceholder: t.promptPlaceholder,
    coverImage: t.coverImage,
    // 只保留 id/label —— 正文永不下发
    prompts: t.prompts.map((p) => ({ id: p.id, label: p.label })),
  }
}

export interface TemplateSelection {
  model: string
  aspectRatio: string
  imageSize: string
  referenceCount: number
  candidatePromptIds: readonly string[]
  userPrompt: string
}

export type TemplateResolution =
  | { ok: true; prompt: string; candidateLabels: string[] }
  | { ok: false; message: string }

/**
 * 校验 + 组装。
 * 顺序固定：systemPrompt → 选中的候选（按模板内顺序） → 用户补充
 * 任何一步不合规都返回 {ok:false}，由路由转 400。
 */
export function resolveTemplateSelection(
  template: ServerGenerateTemplate,
  sel: TemplateSelection,
): TemplateResolution {
  if (template.lockModel && template.recommendedModel && sel.model !== template.recommendedModel) {
    return { ok: false, message: TEMPLATE_MESSAGE.modelLocked(template.recommendedModel) }
  }
  if (template.lockAspectRatio && sel.aspectRatio !== template.recommendedAspectRatio) {
    return { ok: false, message: TEMPLATE_MESSAGE.aspectRatioLocked(template.recommendedAspectRatio) }
  }
  if (template.lockImageSize && sel.imageSize !== template.recommendedImageSize) {
    return { ok: false, message: TEMPLATE_MESSAGE.imageSizeLocked(template.recommendedImageSize) }
  }

  if (sel.referenceCount < template.requiredReferenceImages) {
    return { ok: false, message: TEMPLATE_MESSAGE.requiredReferences(template.requiredReferenceImages) }
  }
  if (template.referenceImageSlots > 0 && sel.referenceCount > template.referenceImageSlots) {
    return { ok: false, message: TEMPLATE_MESSAGE.tooManyReferences(template.referenceImageSlots) }
  }
  if (template.requiresReferenceImage && sel.referenceCount === 0) {
    return { ok: false, message: TEMPLATE_MESSAGE.requiredReferences(1) }
  }

  const ids = sel.candidatePromptIds
  const idset = new Set(ids)
  if (idset.size !== ids.length) {
    return { ok: false, message: TEMPLATE_MESSAGE.duplicateCandidate }
  }
  const chosen = template.prompts.filter((p) => idset.has(p.id))
  if (chosen.length !== idset.size) {
    return { ok: false, message: TEMPLATE_MESSAGE.unknownCandidate }
  }

  const userPrompt = sel.userPrompt.trim()
  if (userPrompt && !template.allowUserPromptInput) {
    return { ok: false, message: TEMPLATE_MESSAGE.userPromptNotAllowed }
  }

  const parts: string[] = []
  if (template.systemPrompt && template.systemPrompt.trim()) parts.push(template.systemPrompt.trim())
  for (const candidate of chosen) {
    const text = candidate.prompt.trim()
    if (text) parts.push(text)
  }
  if (userPrompt) parts.push(userPrompt)

  if (parts.length === 0) return { ok: false, message: TEMPLATE_MESSAGE.emptyPrompt }

  return { ok: true, prompt: parts.join("\n\n"), candidateLabels: chosen.map((p) => p.label) }
}
