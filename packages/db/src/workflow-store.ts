/**
 * 工作流数据模型读写与后台 CRUD 存储服务（T08）。
 *
 * 安全红线：
 *   - 公开查询（listPublishedSystemWorkflows / getPublishedSystemWorkflowById）使用显式白名单 select，
 *     从数据库查询层就物理隔离 server_prompt、instruction、scene_candidates、pose_candidates、hidden_reference_urls。
 *   - 后台 CRUD 仅允许由 admin 路由调用；写入 audit_logs 经 withTenant(tenantId, ...) 满足强制 RLS。
 */
import { Prisma } from "@prisma/client"
import { prisma, withTenant } from "./client"

const PUBLIC_WORKFLOW_SELECT = {
  id: true,
  title: true,
  subtitle: true,
  summary: true,
  coverImage: true,
  demoVideo: true,
  status: true,
  builtInVersion: true,
  sortWeight: true,
  unlockPricePoints: true,
  updatedAt: true,
  steps: {
    orderBy: { seq: "asc" as const },
    select: {
      id: true,
      seq: true,
      sequenceLabel: true,
      title: true,
      summary: true,
      visiblePrompt: true,
      hasServerPrompt: true,
      allowUserPromptInput: true,
      stepKind: true,
      modelId: true,
      modelRouteId: true,
      aspectRatio: true,
      imageSize: true,
      generateCount: true,
      dependsOn: true,
      inputSlots: true,
      qualityLabel: true,
      requiresSpecialHandling: true,
    },
  },
} satisfies Prisma.WorkflowSelect

export type PublicWorkflowRecord = Prisma.WorkflowGetPayload<{
  select: typeof PUBLIC_WORKFLOW_SELECT
}>

export interface AdminWorkflowStepRecord {
  id: string
  workflowId: string
  seq: number
  sequenceLabel: string
  title: string
  summary: string | null
  visiblePrompt: string
  systemPrompt: string | null
  hasServerPrompt: boolean
  allowUserPromptInput: boolean
  stepKind: string
  modelId: string
  modelRouteId: string
  aspectRatio: string
  imageSize: string
  generateCount: number
  dependsOn: string[]
  inputSlots: unknown
  hiddenReferenceUrls: string[]
  requiresSpecialHandling: boolean
  qualityLabel: string | null
  instruction: string | null
  sceneCandidates: string[]
  poseCandidates: string[]
  recoveryConfidence: string | null
}

export interface AdminWorkflowRecord {
  id: string
  tenantId: string | null
  title: string
  subtitle: string | null
  summary: string | null
  coverImage: string | null
  demoVideo: string | null
  status: string
  builtInVersion: string | null
  sortWeight: number
  unlockPricePoints: number
  createdAt: Date
  updatedAt: Date
  stepCount: number
  steps: AdminWorkflowStepRecord[]
}

export interface AdminStepPersistenceInput {
  id: string
  seq: number
  sequenceLabel: string
  title: string
  summary: string | null
  visiblePrompt: string
  systemPrompt: string | null
  hasServerPrompt: boolean
  allowUserPromptInput: boolean
  stepKind: string
  modelId: string
  modelRouteId: string
  aspectRatio: string
  imageSize: string
  generateCount: number
  dependsOn: string[]
  inputSlots: unknown
  hiddenReferenceUrls: string[]
  requiresSpecialHandling: boolean
  qualityLabel: string | null
  instruction: string | null
  sceneCandidates: string[]
  poseCandidates: string[]
  recoveryConfidence: string | null
}

export interface CreateAdminWorkflowParams {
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
  steps: AdminStepPersistenceInput[]
}

export interface UpdateAdminWorkflowParams {
  title?: string
  subtitle?: string | null
  summary?: string | null
  coverImage?: string | null
  demoVideo?: string | null
  status?: string
  builtInVersion?: string | null
  sortWeight?: number
  unlockPricePoints?: number
  steps?: AdminStepPersistenceInput[]
}

const ADMIN_WORKFLOW_INCLUDE = {
  steps: { orderBy: { seq: "asc" as const } },
} satisfies Prisma.WorkflowInclude

type RawAdminWorkflow = Prisma.WorkflowGetPayload<{
  include: typeof ADMIN_WORKFLOW_INCLUDE
}>

function toAdminWorkflowRecord(wf: RawAdminWorkflow): AdminWorkflowRecord {
  return {
    id: wf.id,
    tenantId: wf.tenantId,
    title: wf.title,
    subtitle: wf.subtitle,
    summary: wf.summary,
    coverImage: wf.coverImage,
    demoVideo: wf.demoVideo,
    status: wf.status,
    builtInVersion: wf.builtInVersion,
    sortWeight: wf.sortWeight,
    unlockPricePoints: wf.unlockPricePoints,
    createdAt: wf.createdAt,
    updatedAt: wf.updatedAt,
    stepCount: wf.steps.length,
    steps: wf.steps.map((s) => ({
      id: s.id,
      workflowId: s.workflowId,
      seq: s.seq,
      sequenceLabel: s.sequenceLabel,
      title: s.title,
      summary: s.summary,
      visiblePrompt: s.visiblePrompt,
      systemPrompt: s.serverPrompt,
      hasServerPrompt: s.hasServerPrompt,
      allowUserPromptInput: s.allowUserPromptInput,
      stepKind: s.stepKind,
      modelId: s.modelId,
      modelRouteId: s.modelRouteId,
      aspectRatio: s.aspectRatio,
      imageSize: s.imageSize,
      generateCount: s.generateCount,
      dependsOn: s.dependsOn,
      inputSlots: s.inputSlots,
      hiddenReferenceUrls: s.hiddenReferenceUrls,
      requiresSpecialHandling: s.requiresSpecialHandling,
      qualityLabel: s.qualityLabel,
      instruction: s.instruction,
      sceneCandidates: s.sceneCandidates,
      poseCandidates: s.poseCandidates,
      recoveryConfidence: s.recoveryConfidence,
    })),
  }
}

function toStepCreateData(step: AdminStepPersistenceInput) {
  return {
    id: step.id,
    seq: step.seq,
    sequenceLabel: step.sequenceLabel,
    title: step.title,
    summary: step.summary,
    visiblePrompt: step.visiblePrompt,
    serverPrompt: step.systemPrompt,
    hasServerPrompt: step.hasServerPrompt,
    allowUserPromptInput: step.allowUserPromptInput,
    stepKind: step.stepKind,
    modelId: step.modelId,
    modelRouteId: step.modelRouteId,
    aspectRatio: step.aspectRatio,
    imageSize: step.imageSize,
    generateCount: step.generateCount,
    dependsOn: step.dependsOn,
    inputSlots: step.inputSlots as Prisma.InputJsonValue,
    hiddenReferenceUrls: step.hiddenReferenceUrls,
    requiresSpecialHandling: step.requiresSpecialHandling,
    qualityLabel: step.qualityLabel,
    instruction: step.instruction,
    sceneCandidates: step.sceneCandidates,
    poseCandidates: step.poseCandidates,
    recoveryConfidence: step.recoveryConfidence,
  }
}

/** 公开查询已发布系统工作流列表（物理不查任何服务端隐藏列） */
export async function listPublishedSystemWorkflows(search?: string): Promise<PublicWorkflowRecord[]> {
  const q = search?.trim()
  return prisma.workflow.findMany({
    where: {
      tenantId: null,
      status: "published",
      ...(q
        ? {
            OR: [
              { title: { contains: q, mode: "insensitive" } },
              { subtitle: { contains: q, mode: "insensitive" } },
              { id: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: [{ sortWeight: "desc" }, { id: "asc" }],
    select: PUBLIC_WORKFLOW_SELECT,
  })
}

/** 公开查询单条已发布系统工作流（物理不查任何服务端隐藏列） */
export async function getPublishedSystemWorkflowById(id: string): Promise<PublicWorkflowRecord | null> {
  return prisma.workflow.findFirst({
    where: { id, tenantId: null, status: "published" },
    select: PUBLIC_WORKFLOW_SELECT,
  })
}

/** 后台查询全部系统工作流（含草稿与服务端提示词配置） */
export async function listAdminWorkflows(filter?: {
  status?: string
  search?: string
}): Promise<AdminWorkflowRecord[]> {
  const q = filter?.search?.trim()
  const rows = await prisma.workflow.findMany({
    where: {
      tenantId: null,
      ...(filter?.status ? { status: filter.status } : {}),
      ...(q
        ? {
            OR: [
              { title: { contains: q, mode: "insensitive" } },
              { subtitle: { contains: q, mode: "insensitive" } },
              { id: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: [{ sortWeight: "desc" }, { createdAt: "desc" }, { id: "asc" }],
    include: ADMIN_WORKFLOW_INCLUDE,
  })
  return rows.map(toAdminWorkflowRecord)
}

/** 后台查询单条系统工作流详情 */
export async function getAdminWorkflowById(id: string): Promise<AdminWorkflowRecord | null> {
  const wf = await prisma.workflow.findFirst({
    where: { id, tenantId: null },
    include: ADMIN_WORKFLOW_INCLUDE,
  })
  return wf ? toAdminWorkflowRecord(wf) : null
}

export type AdminCreateWorkflowResult =
  | { status: "ok"; workflow: AdminWorkflowRecord }
  | { status: "conflict"; reason: "workflow_id" | "step_id" }

/** 后台事务创建系统工作流及全部步骤 */
export async function createAdminWorkflow(
  input: CreateAdminWorkflowParams,
): Promise<AdminCreateWorkflowResult> {
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.workflow.findUnique({ where: { id: input.id }, select: { id: true } })
      if (existing) return { status: "conflict", reason: "workflow_id" } as const

      const stepIds = input.steps.map((s) => s.id)
      const dupStep = await tx.workflowStep.findFirst({
        where: { id: { in: stepIds } },
        select: { id: true },
      })
      if (dupStep) return { status: "conflict", reason: "step_id" } as const

      const created = await tx.workflow.create({
        data: {
          id: input.id,
          tenantId: null,
          title: input.title,
          subtitle: input.subtitle,
          summary: input.summary,
          coverImage: input.coverImage,
          demoVideo: input.demoVideo,
          status: input.status,
          builtInVersion: input.builtInVersion,
          sortWeight: input.sortWeight,
          unlockPricePoints: input.unlockPricePoints,
          steps: {
            create: input.steps.map(toStepCreateData),
          },
        },
        include: ADMIN_WORKFLOW_INCLUDE,
      })

      return { status: "ok", workflow: toAdminWorkflowRecord(created) } as const
    })
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { status: "conflict", reason: "workflow_id" }
    }
    throw err
  }
}

export type AdminUpdateWorkflowResult =
  | { status: "ok"; workflow: AdminWorkflowRecord }
  | { status: "not_found" }
  | { status: "conflict"; reason: "step_id" }

/** 后台事务更新工作流元信息与（可选）全量步骤列表 */
export async function updateAdminWorkflow(
  id: string,
  patch: UpdateAdminWorkflowParams,
): Promise<AdminUpdateWorkflowResult> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.workflow.findFirst({
      where: { id, tenantId: null },
      select: { id: true },
    })
    if (!existing) return { status: "not_found" } as const

    if (patch.steps) {
      const stepIds = patch.steps.map((s) => s.id)
      const foreignDup = await tx.workflowStep.findFirst({
        where: { id: { in: stepIds }, workflowId: { not: id } },
        select: { id: true },
      })
      if (foreignDup) return { status: "conflict", reason: "step_id" } as const

      // 原子重建该工作流步骤，避免重排 seq 触发临时 (workflow_id, seq) 唯一键冲突
      await tx.workflowStep.deleteMany({ where: { workflowId: id } })
      await tx.workflowStep.createMany({
        data: patch.steps.map((s) => ({
          workflowId: id,
          ...toStepCreateData(s),
        })),
      })
    }

    const updated = await tx.workflow.update({
      where: { id },
      data: {
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.subtitle !== undefined ? { subtitle: patch.subtitle } : {}),
        ...(patch.summary !== undefined ? { summary: patch.summary } : {}),
        ...(patch.coverImage !== undefined ? { coverImage: patch.coverImage } : {}),
        ...(patch.demoVideo !== undefined ? { demoVideo: patch.demoVideo } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.builtInVersion !== undefined ? { builtInVersion: patch.builtInVersion } : {}),
        ...(patch.sortWeight !== undefined ? { sortWeight: patch.sortWeight } : {}),
        ...(patch.unlockPricePoints !== undefined
          ? { unlockPricePoints: patch.unlockPricePoints }
          : {}),
      },
      include: ADMIN_WORKFLOW_INCLUDE,
    })

    return { status: "ok", workflow: toAdminWorkflowRecord(updated) } as const
  })
}

/** 后台删除系统工作流（级联删除步骤） */
export async function deleteAdminWorkflow(id: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.workflow.findFirst({
      where: { id, tenantId: null },
      select: { id: true },
    })
    if (!existing) return false
    await tx.workflow.delete({ where: { id } })
    return true
  })
}

/** 写入后台操作审计日志（audit_logs 已开启强制 RLS，必须经 withTenant） */
export async function recordWorkflowAuditLog(input: {
  tenantId: string
  userId: string
  action: "workflow.create" | "workflow.update" | "workflow.delete"
  target: string
  ip?: string | null
  detail?: Record<string, unknown>
}): Promise<void> {
  await withTenant(input.tenantId, (db) =>
    db.auditLog.create({
      data: {
        tenantId: input.tenantId,
        userId: input.userId,
        action: input.action,
        target: input.target,
        ip: input.ip ?? null,
        detail: (input.detail ?? {}) as Prisma.InputJsonValue,
      },
    }),
  )
}
