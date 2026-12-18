import { describe, expect, it } from "vitest"
import {
  resolveTemplateSelection,
  toPublicGenerateTemplate,
  type ServerGenerateTemplate,
} from "../src/generate-template"

const base: ServerGenerateTemplate = {
  id: "tpl-x",
  name: "测试模板",
  summary: "摘要",
  systemPrompt: "【系统主指令】只改指定部位",
  recommendedModel: "gemini-nano-banana-2",
  recommendedAspectRatio: "3:4",
  recommendedImageSize: "2K",
  referenceImageSlots: 2,
  requiredReferenceImages: 2,
  hideSystemPrompt: true,
  requiresReferenceImage: true,
  allowUserPromptInput: true,
  lockModel: true,
  lockAspectRatio: true,
  lockImageSize: true,
  promptPlaceholder: "补充要求",
  coverImage: null,
  prompts: [
    { id: "p1", label: "自然版", prompt: "【候选-自然】幅度克制" },
    { id: "p2", label: "强化版", prompt: "【候选-强化】立体度提升" },
  ],
}

const okSel = {
  model: "gemini-nano-banana-2",
  aspectRatio: "3:4",
  imageSize: "2K",
  referenceCount: 2,
  candidatePromptIds: ["p1"],
  userPrompt: "保持真实皮肤纹理",
}

describe("resolveTemplateSelection", () => {
  it("正常：顺序必须是 主指令 → 候选 → 用户补充", () => {
    const r = resolveTemplateSelection(base, okSel)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const parts = r.prompt.split("\n\n")
    expect(parts[0]).toBe("【系统主指令】只改指定部位")
    expect(parts[1]).toBe("【候选-自然】幅度克制")
    expect(parts[2]).toBe("保持真实皮肤纹理")
    expect(r.candidateLabels).toEqual(["自然版"])
  })

  it("候选按模板内顺序拼接，不按传入 id 顺序", () => {
    const r = resolveTemplateSelection(base, { ...okSel, candidatePromptIds: ["p2", "p1"] })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const parts = r.prompt.split("\n\n")
    expect(parts[1]).toBe("【候选-自然】幅度克制")
    expect(parts[2]).toBe("【候选-强化】立体度提升")
  })

  it("锁模型：改模型要拒绝", () => {
    const r = resolveTemplateSelection(base, { ...okSel, model: "gpt-image-2" })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.message).toContain("已锁定")
  })

  it("锁比例 / 锁尺寸：改动要拒绝", () => {
    expect(resolveTemplateSelection(base, { ...okSel, aspectRatio: "16:9" }).ok).toBe(false)
    expect(resolveTemplateSelection(base, { ...okSel, imageSize: "4K" }).ok).toBe(false)
  })

  it("参考图少于必填 → 拒绝；多于槽位 → 拒绝", () => {
    expect(resolveTemplateSelection(base, { ...okSel, referenceCount: 1 }).ok).toBe(false)
    expect(resolveTemplateSelection(base, { ...okSel, referenceCount: 3 }).ok).toBe(false)
  })

  it("未知候选 id → 拒绝", () => {
    const r = resolveTemplateSelection(base, { ...okSel, candidatePromptIds: ["nope"] })
    expect(r.ok).toBe(false)
  })

  it("重复候选 id → 拒绝", () => {
    const r = resolveTemplateSelection(base, { ...okSel, candidatePromptIds: ["p1", "p1"] })
    expect(r.ok).toBe(false)
  })

  it("模板不允许用户补充时，填了要拒绝", () => {
    const t = { ...base, allowUserPromptInput: false }
    expect(resolveTemplateSelection(t, okSel).ok).toBe(false)
  })

  it("没有候选也没有用户补充时，仍能只靠主指令出图", () => {
    const r = resolveTemplateSelection(base, {
      ...okSel,
      candidatePromptIds: [],
      userPrompt: "",
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.prompt).toBe("【系统主指令】只改指定部位")
  })

  it("systemPrompt 为空且无其它内容 → 拒绝（不能空提示词上游）", () => {
    const t = { ...base, systemPrompt: null }
    const r = resolveTemplateSelection(t, { ...okSel, candidatePromptIds: [], userPrompt: "" })
    expect(r.ok).toBe(false)
  })

  it("未锁定字段时允许改（lockModel=false）", () => {
    const t = { ...base, lockModel: false }
    expect(resolveTemplateSelection(t, { ...okSel, model: "gpt-image-2" }).ok).toBe(true)
  })
})

describe("toPublicGenerateTemplate", () => {
  it("公开 DTO 里不能出现 systemPrompt 与候选正文", () => {
    const pub = toPublicGenerateTemplate(base)
    const json = JSON.stringify(pub)
    expect(json).not.toContain("系统主指令")
    expect(json).not.toContain("候选-自然")
    expect("systemPrompt" in pub).toBe(false)
    // 候选只剩 id/label
    expect(pub.prompts).toEqual([
      { id: "p1", label: "自然版" },
      { id: "p2", label: "强化版" },
    ])
  })
})
