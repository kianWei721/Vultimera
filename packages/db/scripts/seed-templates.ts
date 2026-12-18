import "./load-env"
/**
 * 灌入 16 套生成模板（T29b）。
 *
 * 用法：
 *   pnpm seed:templates                只补缺失的模板及其候选
 *   pnpm seed:templates -- --overwrite  按种子重置内置模板及其候选
 *   pnpm seed:templates -- --dry        只校验不写库
 *   pnpm seed:templates -- --prune      同时删除种子文件里已不存在的模板
 *
 * 同一模板及其候选在一个事务内写入。
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { PrismaClient } from "@prisma/client"

const prisma = new PrismaClient()

interface SeedPrompt {
  id: string
  label: string
  prompt: string
}

interface SeedTemplate {
  id: string
  name: string
  summary: string
  systemPrompt: string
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
  scope: string
  enabled: boolean
  sortWeight: number
  prompts: SeedPrompt[]
}

const DRY = process.argv.includes("--dry")
const PRUNE = process.argv.includes("--prune")
const OVERWRITE = process.argv.includes("--overwrite")

async function main() {
  const path = join(process.cwd(), "seed/generate-templates.json")
  const { templates } = JSON.parse(readFileSync(path, "utf8")) as { templates: SeedTemplate[] }

  console.log(`[templates] ${templates.length} 套${DRY ? "（dry-run）" : ""}`)

  // 结构合理性先校验，别把坏数据写进库
  for (const t of templates) {
    if (t.requiredReferenceImages > t.referenceImageSlots) {
      throw new Error(`${t.id}: requiredReferenceImages(${t.requiredReferenceImages}) > referenceImageSlots(${t.referenceImageSlots})`)
    }
    if (t.lockModel && !t.recommendedModel) {
      throw new Error(`${t.id}: lockModel=true 但没有 recommendedModel`)
    }
    if (!t.systemPrompt.trim()) throw new Error(`${t.id}: systemPrompt 为空`)
    if (t.referenceImageSlots > 6) throw new Error(`${t.id}: 参考图槽位超过线路硬上限 6`)
  }

  if (DRY) {
    const withCand = templates.filter((t) => t.prompts.length > 0).length
    const withSlots = templates.filter((t) => t.referenceImageSlots > 0).length
    console.log(`[templates] dry-run 通过：主指令 ${templates.length}/${templates.length}，` +
      `候选 ${withCand}/${templates.length}，有槽位 ${withSlots}/${templates.length}`)
    console.log(`[templates] ${OVERWRITE ? "重置模式会覆盖已有模板" : "默认只补缺失，已有模板及候选会跳过"}；dry-run 未查询数据库`)
    return
  }

  let inserted = 0
  let overwritten = 0
  let skipped = 0
  for (const t of templates) {
    const data = {
      name: t.name,
      summary: t.summary,
      systemPrompt: t.systemPrompt,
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
      scope: t.scope,
      enabled: t.enabled,
      sortWeight: t.sortWeight,
    }

    const outcome = await prisma.$transaction(async (db) => {
      // 由主键约束决定是否为本次新建，避免并发灌种时修改已存在的模板。
      const created = await db.generateTemplate.createMany({
        data: { id: t.id, ...data },
        skipDuplicates: true,
      })
      if (created.count === 0 && !OVERWRITE) return "skipped"

      const candidates = t.prompts.map((p, index) => ({
        ...p,
        templateId: t.id,
        sortWeight: t.prompts.length - index,
      }))
      if (created.count === 1) {
        if (candidates.length) await db.generateTemplatePrompt.createMany({ data: candidates })
        return "inserted"
      }

      await db.generateTemplate.update({ where: { id: t.id }, data })
      for (const candidate of candidates) {
        const { id, templateId, ...fields } = candidate
        await db.generateTemplatePrompt.upsert({
          where: { id, templateId },
          create: candidate,
          update: fields,
        })
      }
      const ids = candidates.map((candidate) => candidate.id)
      await db.generateTemplatePrompt.deleteMany({
        where: { templateId: t.id, ...(ids.length ? { id: { notIn: ids } } : {}) },
      })
      return "overwritten"
    })

    if (outcome === "skipped") {
      skipped++
      continue
    }
    if (outcome === "inserted") inserted++
    else overwritten++
    console.log(`  ✓ ${t.id.padEnd(30)} ${t.name}　槽位 ${t.referenceImageSlots}/必填 ${t.requiredReferenceImages}　候选 ${t.prompts.length}`)
  }

  if (PRUNE) {
    const keepIds = templates.map((t) => t.id)
    const del = await prisma.generateTemplate.deleteMany({ where: { id: { notIn: keepIds } } })
    if (del.count > 0) console.log(`[templates] 清理了 ${del.count} 套不在种子里的模板`)
  }

  const total = await prisma.generateTemplate.count()
  const cand = await prisma.generateTemplatePrompt.count()
  console.log(`[templates] 新增 ${inserted} 套，覆盖 ${overwritten} 套，跳过 ${skipped} 套；库内 ${total} 套 / ${cand} 条候选提示词`)
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
