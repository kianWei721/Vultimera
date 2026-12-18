import { z } from "zod"
import type { TemplateMutationResult } from "@moto/db"
import { ADMIN_TEMPLATE_COPY as COPY, ASPECT_RATIOS, AppError, ERROR_MESSAGE, type ImageSize, IMAGE_SIZES } from "@moto/shared"

const templateId = z.string().regex(/^[a-z0-9-]{3,40}$/, COPY.invalidId)
const imageSizes = Object.keys(IMAGE_SIZES) as [ImageSize, ...ImageSize[]]
const promptText = z.string().transform((value) => value.trim() ? value : "").nullable()
const fields = z.object({
  name: z.string().trim().min(1),
  summary: z.string(),
  systemPrompt: promptText,
  recommendedModel: z.string().trim().min(1).nullable(),
  recommendedAspectRatio: z.enum(ASPECT_RATIOS),
  recommendedImageSize: z.enum(imageSizes),
  referenceImageSlots: z.number().int().min(0).max(6),
  requiredReferenceImages: z.number().int().min(0).max(6),
  requiresReferenceImage: z.boolean(),
  hideSystemPrompt: z.boolean(),
  allowUserPromptInput: z.boolean(),
  lockModel: z.boolean(),
  lockAspectRatio: z.boolean(),
  lockImageSize: z.boolean(),
  promptPlaceholder: z.string().trim().nullable(),
  coverImage: z.string().trim().nullable(),
  enabled: z.boolean(),
  sortWeight: z.number().int().min(-2147483648).max(2147483647),
})
const candidate = z.object({
  id: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1, COPY.missingCandidateLabel),
  prompt: promptText,
}).strict()
const distinctCandidates = (items: { id: string }[]) => new Set(items.map((item) => item.id)).size === items.length
const createPrompts = z.array(candidate.extend({ prompt: z.string().refine((value) => Boolean(value.trim()), COPY.missingCandidatePrompt) }))
  .max(6).refine(distinctCandidates)
const patchPrompts = z.array(candidate).max(6).refine(distinctCandidates)
const create = fields.partial().required({
  name: true, recommendedAspectRatio: true, recommendedImageSize: true,
}).extend({
  id: templateId,
  summary: z.string().default(""),
  prompts: createPrompts.optional(),
}).strict().refine((data) => (data.requiredReferenceImages ?? 0) <= (data.referenceImageSlots ?? 0), {
  message: COPY.invalidReferences,
}).refine((data) => !data.lockModel || Boolean(data.recommendedModel), {
  message: COPY.missingModel,
})
const patch = fields.partial().extend({ prompts: patchPrompts.optional() }).strict()
  .refine((data) => data.requiredReferenceImages === undefined || data.referenceImageSlots === undefined ||
    data.requiredReferenceImages <= data.referenceImageSlots, COPY.invalidReferences)
  .refine((data) => data.lockModel !== true || data.recommendedModel !== null, COPY.missingModel)
const list = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
})

function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, input: unknown): T {
  const result = schema.safeParse(input, { errorMap: () => ({ message: ERROR_MESSAGE.INVALID_PARAM }) })
  if (!result.success) throw new AppError("INVALID_PARAM", result.error.issues[0]?.message)
  return result.data
}

export const parseAdminTemplateId = (value: unknown) => parse(templateId, value)
export const parseAdminTemplateList = (value: unknown) => parse(list, value)
export const parseAdminTemplateCreate = (value: unknown) => parse(create, value)
export const parseAdminTemplatePatch = (value: unknown) => parse(patch, value)

export function assertAdminTemplateMutation(result: TemplateMutationResult) {
  if (result === "ok") return
  if (result === "notFound") throw new AppError("NOT_FOUND")
  if (result === "idConflict") throw new AppError("TEMPLATE_EXISTS")
  throw new AppError("INVALID_PARAM", COPY[result])
}
