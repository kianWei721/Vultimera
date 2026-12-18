/**
 * 多租户组织、成员与租户级自定义工作流存储服务（T17，铺垫 T18）。
 *
 * 铁律 ② ③：
 *   - 所有租户成员 / 租户自定义工作流 / 审计日志读写必须走 withTenant(tenantId, ...)，
 *     在 app_rw 角色与强制 RLS 下执行，从数据库层阻断跨租户读/写/删。
 *   - 租户工作流对外查询使用显式白名单 select，永不暴露服务端隐藏提示词列。
 */
import { Prisma } from "@prisma/client"
import { prisma, withTenant } from "./client"

const TENANT_WORKFLOW_PUBLIC_SELECT = {
  id: true,
  tenantId: true,
  title: true,
  subtitle: true,
  summary: true,
  coverImage: true,
  demoVideo: true,
  status: true,
  sortWeight: true,
  unlockPricePoints: true,
  createdAt: true,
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

export type TenantWorkflowRecord = Prisma.WorkflowGetPayload<{
  select: typeof TENANT_WORKFLOW_PUBLIC_SELECT
}>

export interface TenantMemberRecord {
  tenantId: string
  userId: string
  role: string
  department: string | null
  pointQuota: number | null
  joinedAt: Date
}

/** 按 slug 查找租户基础信息（tenants 为全局索引表） */
export async function findTenantBySlug(slug: string): Promise<{
  id: string
  slug: string
  name: string
  status: string
} | null> {
  return prisma.tenant.findUnique({
    where: { slug },
    select: { id: true, slug: true, name: true, status: true },
  })
}

/** 查询当前租户内的单个成员（跨租户在 RLS 下恒返 null） */
export async function findTenantMember(
  tenantId: string,
  userId: string,
): Promise<TenantMemberRecord | null> {
  return withTenant(tenantId, (db) =>
    db.tenantMember.findFirst({
      where: { tenantId, userId },
      select: {
        tenantId: true,
        userId: true,
        role: true,
        department: true,
        pointQuota: true,
        joinedAt: true,
      },
    }),
  )
}

/** 更新当前租户成员角色（跨租户成员在 RLS 下不可见，恒返 null） */
export async function updateTenantMemberRole(input: {
  tenantId: string
  targetUserId: string
  role: "tenant_owner" | "tenant_admin" | "designer" | "viewer"
  actorUserId: string
}): Promise<TenantMemberRecord | null> {
  return withTenant(input.tenantId, async (db) => {
    const existing = await db.tenantMember.findFirst({
      where: { tenantId: input.tenantId, userId: input.targetUserId },
      select: { tenantId: true, userId: true, role: true },
    })
    if (!existing) return null

    const updated = await db.tenantMember.update({
      where: {
        tenantId_userId: { tenantId: input.tenantId, userId: input.targetUserId },
      },
      data: { role: input.role },
      select: {
        tenantId: true,
        userId: true,
        role: true,
        department: true,
        pointQuota: true,
        joinedAt: true,
      },
    })

    await db.auditLog.create({
      data: {
        tenantId: input.tenantId,
        userId: input.actorUserId,
        action: "tenant.member.role",
        target: input.targetUserId,
        detail: { previousRole: existing.role, nextRole: input.role } as Prisma.InputJsonValue,
      },
    })

    return updated
  })
}

/** 列出当前租户自定义工作流（仅返回本租户行，显式白名单不查隐藏提示词） */
export async function listTenantWorkflows(tenantId: string): Promise<TenantWorkflowRecord[]> {
  return withTenant(tenantId, (db) =>
    db.workflow.findMany({
      where: { tenantId },
      orderBy: [{ sortWeight: "desc" }, { createdAt: "desc" }],
      select: TENANT_WORKFLOW_PUBLIC_SELECT,
    }),
  )
}

export interface CreateTenantWorkflowInput {
  tenantId: string
  actorUserId: string
  id: string
  title: string
  subtitle?: string | null
  summary?: string | null
  status?: "draft" | "published"
  steps: Array<{
    id: string
    seq: number
    sequenceLabel: string
    title: string
    visiblePrompt: string
    stepKind?: "generate" | "manual"
    modelId: string
    modelRouteId: string
    aspectRatio: string
    imageSize: string
    generateCount: number
    dependsOn: string[]
  }>
}

/** 在当前租户上下文内创建自定义工作流（跨租户或重复 ID 拒绝） */
export async function createTenantWorkflow(
  input: CreateTenantWorkflowInput,
): Promise<{ status: "ok"; workflow: TenantWorkflowRecord } | { status: "conflict" }> {
  try {
    return await withTenant(input.tenantId, async (db) => {
      const created = await db.workflow.create({
        data: {
          id: input.id,
          tenantId: input.tenantId,
          title: input.title,
          subtitle: input.subtitle ?? null,
          summary: input.summary ?? null,
          status: input.status ?? "draft",
          steps: {
            create: input.steps.map((s) => ({
              id: s.id,
              seq: s.seq,
              sequenceLabel: s.sequenceLabel,
              title: s.title,
              visiblePrompt: s.visiblePrompt,
              hasServerPrompt: false,
              allowUserPromptInput: true,
              stepKind: s.stepKind ?? "generate",
              modelId: s.modelId,
              modelRouteId: s.modelRouteId,
              aspectRatio: s.aspectRatio,
              imageSize: s.imageSize,
              generateCount: s.generateCount,
              dependsOn: s.dependsOn,
              inputSlots: [] as Prisma.InputJsonValue,
              hiddenReferenceUrls: [],
              sceneCandidates: [],
              poseCandidates: [],
            })),
          },
        },
        select: TENANT_WORKFLOW_PUBLIC_SELECT,
      })

      await db.auditLog.create({
        data: {
          tenantId: input.tenantId,
          userId: input.actorUserId,
          action: "tenant.workflow.create",
          target: created.id,
          detail: { title: created.title, stepCount: created.steps.length } as Prisma.InputJsonValue,
        },
      })

      return { status: "ok" as const, workflow: created }
    })
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { status: "conflict" as const }
    }
    throw err
  }
}

/** 删除当前租户自定义工作流（跨租户或系统工作流在 RLS + tenantId 过滤下返回 false → 404） */
export async function deleteTenantWorkflow(
  tenantId: string,
  workflowId: string,
  actorUserId: string,
): Promise<boolean> {
  return withTenant(tenantId, async (db) => {
    const existing = await db.workflow.findFirst({
      where: { id: workflowId, tenantId },
      select: { id: true, title: true },
    })
    if (!existing) return false

    const { count } = await db.workflow.deleteMany({
      where: { id: existing.id, tenantId },
    })
    if (count === 0) return false

    await db.auditLog.create({
      data: {
        tenantId,
        userId: actorUserId,
        action: "tenant.workflow.delete",
        target: existing.id,
        detail: { title: existing.title } as Prisma.InputJsonValue,
      },
    })

    return true
  })
}
