import { NextRequest } from "next/server"
import { z } from "zod"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"
import { enqueueGenerationTask } from "@/lib/queue"
import {
  ASPECT_RATIOS,
  GENERATE_MESSAGE,
  IMAGE_SIZES,
  MAX_GENERATE_COUNT,
  TEMPLATE_MESSAGE,
  TENANT_MESSAGE,
  type ImageSize,
} from "@moto/shared"
import {
  assertPromptSafe,
  resolveTemplateSelection,
  buildModelCatalogFromRoutes,
  calculateGeneratePoints,
  canGenerateWithTenantRole,
  hasGenerateAccess,
  resolveGenerateRoute,
  resolveVisibleWatermarkFlag,
} from "@moto/domain"
import { failTaskWithRefund, getGenerateTemplateForServer, listPublicModelRoutes, reserveAndCreateTask } from "@moto/db"

const IMAGE_SIZE_KEYS = Object.keys(IMAGE_SIZES) as [ImageSize, ...ImageSize[]]

const generateSchema = z.object({
  prompt: z
    .string({
      required_error: GENERATE_MESSAGE.promptRequired,
      invalid_type_error: GENERATE_MESSAGE.promptRequired,
    })
    .max(2000, GENERATE_MESSAGE.promptTooLong)
    .refine((prompt) => prompt === "" || prompt.trim().length > 0, GENERATE_MESSAGE.promptRequired)
    .transform((prompt) => prompt.trim()),
  referenceUrls: z
    .array(z.string().url(GENERATE_MESSAGE.invalidRefUrl))
    .max(6, GENERATE_MESSAGE.refLimitExceeded)
    .default([]),
  templateId: z
    .string()
    .max(64, TEMPLATE_MESSAGE.idTooLong)
    .trim()
    .min(1, TEMPLATE_MESSAGE.idRequired)
    .nullable()
    .default(null),
  templateCandidatePromptIds: z
    .array(z.string().max(64, TEMPLATE_MESSAGE.candidateIdTooLong))
    .max(6, TEMPLATE_MESSAGE.tooManyCandidates)
    .default([]),
  model: z.string().trim().min(1, GENERATE_MESSAGE.invalidModelOrRoute),
  modelRouteId: z.string().trim().min(1, GENERATE_MESSAGE.invalidModelOrRoute),
  aspectRatio: z.enum(ASPECT_RATIOS),
  imageSize: z.enum(IMAGE_SIZE_KEYS),
  generateCount: z.number().int().min(1).max(MAX_GENERATE_COUNT),
  canvasId: z.string().nullable().default(null),
  camera: z.null().default(null),
  complianceConsent: z.literal(true, {
    errorMap: () => ({ message: GENERATE_MESSAGE.complianceRequired }),
  }),
  idemKey: z.string().trim().min(1).max(128).optional(),
})
  // 模板允许仅使用服务端主指令，自由生成必须输入提示词。
  .refine((data) => data.prompt.length > 0 || Boolean(data.templateId), {
    path: ["prompt"],
    message: GENERATE_MESSAGE.promptRequired,
  })
  .refine((data) => data.templateCandidatePromptIds.length === 0 || Boolean(data.templateId), {
    path: ["templateCandidatePromptIds"],
    message: TEMPLATE_MESSAGE.candidatesRequireTemplate,
  })

/**
 * 提交生成任务（T05）。
 * 校验顺序：参数 → 鉴权 → 权限 → 积分预扣 & 落库 → 异步入队
 */
export async function POST(req: NextRequest) {
  try {
    // 1. 参数校验 + 内容安全前置审核（400，违规绝不上游）
    const parsed = generateSchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return fail("INVALID_PARAM", parsed.error.issues[0]?.message)
    const data = parsed.data

    // 1.1 模板解析（T29b）：锁模型/比例/尺寸、校验参考图槽位、组装服务端提示词
    //     顺序固定：模板主指令 → 选中候选 → 用户补充（铁律 ①）
    let effectivePrompt = data.prompt
    if (data.templateId) {
      const template = await getGenerateTemplateForServer(data.templateId)
      if (!template) return fail("INVALID_PARAM", TEMPLATE_MESSAGE.notFound)

      const resolved = resolveTemplateSelection(template, {
        model: data.model,
        aspectRatio: data.aspectRatio,
        imageSize: data.imageSize,
        referenceCount: data.referenceUrls.length,
        candidatePromptIds: data.templateCandidatePromptIds,
        userPrompt: data.prompt,
      })
      if (!resolved.ok) return fail("INVALID_PARAM", resolved.message)
      effectivePrompt = resolved.prompt
    }

    // 内容安全要在「拼好的最终提示词」上再查一遍（模板主指令也过一遍）
    assertPromptSafe(effectivePrompt)

    const catalog = buildModelCatalogFromRoutes(await listPublicModelRoutes())
    const matched = resolveGenerateRoute(catalog, data.model, data.modelRouteId)
    if (!matched) return fail("INVALID_PARAM", GENERATE_MESSAGE.invalidModelOrRoute)
    if (data.referenceUrls.length > matched.route.maxRef) {
      return fail("INVALID_PARAM", GENERATE_MESSAGE.refLimitExceeded)
    }

    // 2. 鉴权（401 / 403 停用）
    const session = await requireSession()

    // 3. 权限（403）
    if (!canGenerateWithTenantRole(session.user.tenantRole, session.user.role)) {
      return fail("FORBIDDEN", TENANT_MESSAGE.viewerGenerateForbidden)
    }
    if (!hasGenerateAccess(session.access)) {
      return fail("NO_ACCESS_PERMISSION")
    }

    // 4. 积分预扣 & 任务落库（402 余额不足；铁律 ④ 只动 frozen）
    const pointsRequired = calculateGeneratePoints(matched.route, data.imageSize, data.generateCount)
    const headerIdem = req.headers.get("idempotency-key")?.trim() || undefined
    const idemKey = data.idemKey ?? headerIdem ?? null

    const reserved = await reserveAndCreateTask({
      tenantId: session.tenantId,
      userId: session.user.id,
      routeId: matched.route.id,
      modelId: matched.model.id,
      prompt: effectivePrompt,
      aspectRatio: data.aspectRatio,
      imageSize: data.imageSize,
      generateCount: data.generateCount,
      refUrls: data.referenceUrls,
      templateId: data.templateId,
      pointsReserved: pointsRequired,
      idemKey,
    })

    if (!reserved.ok) return fail(reserved.reason)

    // 5. 异步入队 BullMQ（入队失败则立即回滚释放冻结积分）
    if (!reserved.duplicate) {
      try {
        await enqueueGenerationTask({
          taskId: reserved.task.id,
          tenantId: session.tenantId,
          userId: session.user.id,
          request: {
            prompt: effectivePrompt,
            refImages: data.referenceUrls,
            ratio: data.aspectRatio,
            size: data.imageSize,
            count: data.generateCount,
            watermark: resolveVisibleWatermarkFlag(),
            tenantId: session.tenantId,
            taskId: reserved.task.id,
            modelId: matched.model.id,
            routeId: matched.route.id,
          },
        })
      } catch {
        await failTaskWithRefund(session.tenantId, reserved.task.id, {
          terminalStatus: "failed",
          errorCode: "ENQUEUE_FAILED",
        })
        return fail("INTERNAL", GENERATE_MESSAGE.submitFailed)
      }
    }

    return ok({
      task: reserved.task,
      assets: reserved.task.results,
      pointsBalance: reserved.availableAfter,
    })
  } catch (e) {
    return handleError(e)
  }
}
