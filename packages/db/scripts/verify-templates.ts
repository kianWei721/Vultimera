import "./load-env"
/**
 * 生成模板核验（T29b）。
 *
 * 用法：pnpm verify:templates
 * 核验：
 *   1) 库里 16 套、每套 systemPrompt 非空、requiredRef ≤ slots
 *   2) 公开 DTO 不含 systemPrompt / 候选正文（红线：铁律 ②）
 *   3) 每套模板在「推荐配置」下都能拼出非空提示词
 */
import { PrismaClient } from "@prisma/client"
import { resolveTemplateSelection, toPublicGenerateTemplate } from "../../domain/src/generate-template"

const prisma = new PrismaClient()

async function main() {
  const rows = await prisma.generateTemplate.findMany({
    where: { enabled: true },
    orderBy: [{ sortWeight: "desc" }, { id: "asc" }],
    include: { prompts: { orderBy: { sortWeight: "asc" } } },
  })

  let fail = 0
  const say = (ok: boolean, msg: string) => {
    if (!ok) fail++
    console.log(`  ${ok ? "✓" : "✗"} ${msg}`)
  }

  console.log(`\n[1] 模板数量`)
  say(rows.length === 16, `启用模板 16 套（实际 ${rows.length}）`)

  console.log(`\n[2] 结构完整性`)
  for (const t of rows) {
    const tpl = {
      id: t.id, name: t.name, summary: t.summary, systemPrompt: t.systemPrompt,
      recommendedModel: t.recommendedModel,
      recommendedAspectRatio: t.recommendedAspectRatio,
      recommendedImageSize: t.recommendedImageSize,
      referenceImageSlots: t.referenceImageSlots,
      requiredReferenceImages: t.requiredReferenceImages,
      hideSystemPrompt: t.hideSystemPrompt,
      requiresReferenceImage: t.requiresReferenceImage,
      allowUserPromptInput: t.allowUserPromptInput,
      lockModel: t.lockModel, lockAspectRatio: t.lockAspectRatio, lockImageSize: t.lockImageSize,
      promptPlaceholder: t.promptPlaceholder, coverImage: t.coverImage,
      prompts: t.prompts.map((p) => ({ id: p.id, label: p.label, prompt: p.prompt })),
    }

    const issues: string[] = []
    if (!tpl.systemPrompt || !tpl.systemPrompt.trim()) issues.push("systemPrompt 为空")
    if (tpl.requiredReferenceImages > tpl.referenceImageSlots) issues.push("requiredRef > slots")
    if (tpl.lockModel && !tpl.recommendedModel) issues.push("lockModel 但无 recommendedModel")
    if (tpl.referenceImageSlots > 6) issues.push("slots > 6（线路硬上限）")

    // 按推荐配置拼一次
    const r = resolveTemplateSelection(tpl, {
      model: tpl.recommendedModel ?? "gemini-nano-banana-2",
      aspectRatio: tpl.recommendedAspectRatio,
      imageSize: tpl.recommendedImageSize,
      referenceCount: tpl.requiredReferenceImages,
      candidatePromptIds: [],
      userPrompt: "",
    })
    if (!r.ok) issues.push(`默认配置拼装失败：${r.message}`)
    else if (r.prompt.length < 40) issues.push(`拼装结果过短（${r.prompt.length} 字）`)

    say(issues.length === 0, `${t.id.padEnd(28)} ${t.name}` + (issues.length ? `　→ ${issues.join("; ")}` : ""))
  }

  console.log(`\n[3] 红线：公开 DTO 不得含 systemPrompt / 候选正文`)
  let leaked = 0
  for (const t of rows) {
    const pub = toPublicGenerateTemplate({
      ...t,
      prompts: t.prompts.map((p) => ({ id: p.id, label: p.label, prompt: p.prompt })),
    })
    const json = JSON.stringify(pub)
    if (json.includes("systemPrompt")) leaked++
    if (t.systemPrompt && json.includes(t.systemPrompt.slice(0, 20))) leaked++
    for (const p of t.prompts) {
      if (json.includes(p.prompt.slice(0, 20))) leaked++
    }
  }
  say(leaked === 0, `16 套模板公开 DTO 均无泄漏（违规 ${leaked}）`)

  console.log("\n" + "─".repeat(56))
  console.log(`模板核验：${rows.length} 套 | 候选 ${rows.reduce((n, t) => n + t.prompts.length, 0)} 条 | 失败 ${fail}`)
  if (fail > 0) process.exit(1)
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
