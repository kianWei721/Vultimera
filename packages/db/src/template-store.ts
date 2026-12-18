/**
 * 生成模板存储服务（T29b）。
 *
 * 安全红线（铁律 ②）：公开查询用显式白名单 select，从数据库层就物理排除
 * `system_prompt` 与候选提示词正文（generate_template_prompts.prompt），
 * 只下发 {id,label}。服务端使用走 getGenerateTemplateForServer，函数名带 ForServer 便于审计。
 */
import { Prisma } from "@prisma/client"
import { prisma, withTenant } from "./client"

/** 公开 DTO 用：只有 id/label，没有 prompt 正文 */
export interface PublicTemplatePromptRow {
  id: string
  label: string
}

export interface PublicGenerateTemplateRow {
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
  prompts: PublicTemplatePromptRow[]
}

/** 服务端专用：带 systemPrompt 与候选提示词正文 */
export interface ServerGenerateTemplateRow extends Omit<PublicGenerateTemplateRow, "prompts"> {
  systemPrompt: string | null
  prompts: { id: string; label: string; prompt: string }[]
}

const PUBLIC_SELECT = {
  id: true,
  name: true,
  summary: true,
  recommendedModel: true,
  recommendedAspectRatio: true,
  recommendedImageSize: true,
  referenceImageSlots: true,
  requiredReferenceImages: true,
  hideSystemPrompt: true,
  requiresReferenceImage: true,
  allowUserPromptInput: true,
  lockModel: true,
  lockAspectRatio: true,
  lockImageSize: true,
  promptPlaceholder: true,
  coverImage: true,
  prompts: {
    orderBy: { sortWeight: "asc" as const },
    select: { id: true, label: true },   // ← 故意不 select prompt
  },
} as const

const SERVER_SELECT = {
  ...PUBLIC_SELECT,
  systemPrompt: true,
  prompts: {
    orderBy: { sortWeight: "asc" as const },
    select: { id: true, label: true, prompt: true },
  },
} as const

/** 启用的系统模板，按 sortWeight 降序 */
export async function listPublicGenerateTemplates(): Promise<PublicGenerateTemplateRow[]> {
  return prisma.generateTemplate.findMany({
    where: { enabled: true, scope: "system" },
    orderBy: [{ sortWeight: "desc" }, { id: "asc" }],
    select: PUBLIC_SELECT,
  }) as unknown as Promise<PublicGenerateTemplateRow[]>
}

/** 服务端取模板（含主指令与候选正文）。只给 /api/generate 用 */
export async function getGenerateTemplateForServer(
  templateId: string,
): Promise<ServerGenerateTemplateRow | null> {
  return prisma.generateTemplate.findFirst({
    where: { id: templateId, enabled: true },
    select: SERVER_SELECT,
  }) as unknown as Promise<ServerGenerateTemplateRow | null>
}

/** 后台/核验用：全量（含停用） */
export async function listAllGenerateTemplates(): Promise<ServerGenerateTemplateRow[]> {
  return prisma.generateTemplate.findMany({
    orderBy: [{ sortWeight: "desc" }, { id: "asc" }],
    select: SERVER_SELECT,
  }) as unknown as Promise<ServerGenerateTemplateRow[]>
}

const ADMIN_SELECT = {
  ...SERVER_SELECT,
  enabled: true,
  scope: true,
  sortWeight: true,
  updatedAt: true,
} as const

type AdminTemplateRow = Prisma.GenerateTemplateGetPayload<{ select: typeof ADMIN_SELECT }>

export type AdminTemplateDetail = Omit<AdminTemplateRow, "updatedAt"> & { updatedAt: string }
export type AdminTemplateSummary = Omit<AdminTemplateDetail, "systemPrompt" | "prompts"> & {
  hasSystemPrompt: boolean
  systemPromptLength: number
  prompts: { id: string; label: string; hasPrompt: boolean }[]
}

export type AdminTemplatePatch = Partial<Omit<AdminTemplateDetail, "id" | "scope" | "updatedAt" | "prompts">> & {
  prompts?: { id: string; label: string; prompt: string | null }[]
}
export type AdminTemplateCreate = AdminTemplatePatch & {
  id: string
  name: string
  summary: string
  recommendedAspectRatio: string
  recommendedImageSize: string
}

type TemplateAuditActor = { tenantId: string; userId: string }
export type TemplateMutationResult = "ok" | "notFound" | "idConflict" | "invalidReferences" | "missingModel" | "missingCandidatePrompt"

function toAdminSummary(row: AdminTemplateRow): AdminTemplateSummary {
  const { systemPrompt, prompts, updatedAt, ...metadata } = row
  return {
    ...metadata,
    updatedAt: updatedAt.toISOString(),
    hasSystemPrompt: Boolean(systemPrompt?.trim()),
    systemPromptLength: Array.from(systemPrompt ?? "").length,
    prompts: prompts.map(({ id, label, prompt }) => ({ id, label, hasPrompt: Boolean(prompt.trim()) })),
  }
}

export async function listTemplatesForAdmin(tenantId: string, page: number, pageSize: number) {
  return withTenant(tenantId, async (db) => {
    const total = await db.generateTemplate.count()
    const rows = await db.generateTemplate.findMany({
      select: ADMIN_SELECT,
      orderBy: [{ sortWeight: "desc" }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    })
    return { templates: rows.map(toAdminSummary), total, page, pageSize }
  })
}

function templateIdConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
}

function auditLogData(actor: TemplateAuditActor, action: string, target: string, fields: string[] = []) {
  return { ...actor, action, target, detail: { fields } }
}

export async function readTemplateForAdmin(actor: TemplateAuditActor, id: string): Promise<AdminTemplateDetail | null> {
  return withTenant(actor.tenantId, async (db) => {
    // 读取父行与候选期间阻止同一模板被修改，审计成功后才返回正文。
    const locked = await db.$queryRaw<{ id: string }[]>`SELECT id FROM generate_templates WHERE id = ${id} FOR SHARE`
    if (locked.length === 0) return null
    const row = await db.generateTemplate.findUniqueOrThrow({ where: { id }, select: ADMIN_SELECT })
    await db.auditLog.create({ data: auditLogData(actor, "template.read", id) })
    return { ...row, updatedAt: row.updatedAt.toISOString() }
  })
}

export async function createTemplateForAdmin(tenantId: string, input: AdminTemplateCreate): Promise<TemplateMutationResult> {
  const { prompts, ...fields } = input
  try {
    await withTenant(tenantId, (db) => db.generateTemplate.create({
      data: {
        ...fields,
        prompts: prompts?.length
          ? { create: prompts.map(({ id, label, prompt }, index) => ({ id, label, prompt: prompt ?? "", sortWeight: index })) }
          : undefined,
      },
      select: { id: true },
    }))
    return "ok"
  } catch (error) {
    if (templateIdConflict(error)) return "idConflict"
    throw error
  }
}

export async function updateTemplateForAdmin(
  actor: TemplateAuditActor,
  id: string,
  input: AdminTemplatePatch,
): Promise<TemplateMutationResult> {
  try {
    return await withTenant(actor.tenantId, async (db) => {
      // 锁定父行后再读取原字段，避免并发修订之间错误地保留旧候选正文。
      const locked = await db.$queryRaw<{ id: string }[]>`SELECT id FROM generate_templates WHERE id = ${id} FOR UPDATE`
      if (locked.length === 0) return "notFound"
      const current = await db.generateTemplate.findUniqueOrThrow({ where: { id }, select: ADMIN_SELECT })
      const { prompts, systemPrompt, ...fields } = input
      const changes: typeof fields & { systemPrompt?: string | null } = { ...fields }
      if (systemPrompt !== undefined && systemPrompt !== "") changes.systemPrompt = systemPrompt
      const after = { ...current, ...changes }

      if (after.requiredReferenceImages > after.referenceImageSlots) return "invalidReferences"
      if (after.lockModel && !after.recommendedModel?.trim()) return "missingModel"

      const changedFields = (Object.keys(changes) as (keyof typeof changes)[])
        .filter((field) => changes[field] !== current[field])
      const previous = new Map(current.prompts.map((prompt) => [prompt.id, prompt]))
      if (prompts?.some((candidate) => !previous.has(candidate.id) && !candidate.prompt?.trim())) {
        return "missingCandidatePrompt"
      }
      const candidates = prompts?.map((candidate, index) => ({
        ...candidate,
        prompt: (candidate.prompt === "" ? previous.get(candidate.id)?.prompt : candidate.prompt) ?? "",
        sortWeight: index,
      }))
      const candidatesChanged = candidates && (
        candidates.length !== current.prompts.length ||
        candidates.some((candidate, index) => {
          const original = current.prompts[index]
          return candidate.id !== original?.id || candidate.label !== original.label || candidate.prompt !== original.prompt
        })
      )

      if (candidatesChanged) {
        await db.generateTemplatePrompt.deleteMany({
          where: { templateId: id, id: { notIn: candidates.map((candidate) => candidate.id) } },
        })
        for (const candidate of candidates) {
          const { id: candidateId, ...data } = candidate
          if (previous.has(candidate.id)) {
            await db.generateTemplatePrompt.update({ where: { id: candidateId, templateId: id }, data })
          } else {
            await db.generateTemplatePrompt.create({ data: { id: candidateId, ...data, templateId: id } })
          }
        }
      }

      if (changedFields.length > 0 || candidatesChanged) {
        await db.generateTemplate.update({ where: { id }, data: { ...changes, updatedAt: new Date() } })
      }
      await db.auditLog.create({
        data: auditLogData(actor, "template.update", id, candidatesChanged ? [...changedFields, "prompts"] : changedFields),
      })
      return "ok"
    })
  } catch (error) {
    if (templateIdConflict(error)) return "idConflict"
    throw error
  }
}

export async function deleteTemplateForAdmin(actor: TemplateAuditActor, id: string): Promise<TemplateMutationResult> {
  return withTenant(actor.tenantId, async (db) => {
    const deleted = await db.generateTemplate.deleteMany({ where: { id } })
    if (deleted.count === 0) return "notFound"
    await db.auditLog.create({ data: auditLogData(actor, "template.delete", id) })
    return "ok"
  })
}
