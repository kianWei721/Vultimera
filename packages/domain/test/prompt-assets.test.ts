import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { composePrompt } from "../src/prompt-compose"
import { DEFAULT_PROMPT_TEMPLATES } from "../src/prompt-templates"

interface SeedStep {
  stepId: string
  recovered: {
    instruction: string | null
    sceneCandidates: string[]
    poseCandidates: string[]
    composed: boolean
  }
}

interface SeedJson {
  workflows: Array<{ id: string; steps: SeedStep[] }>
}

describe("T29 提示词资产（16 套模板 + 73 步三段式 73/73 可组合）", () => {
  it("内置 16 套医美预设模板，ID 唯一且均非空", () => {
    expect(DEFAULT_PROMPT_TEMPLATES).toHaveLength(16)
    const ids = new Set(DEFAULT_PROMPT_TEMPLATES.map((t) => t.id))
    expect(ids.size).toBe(16)
    for (const tpl of DEFAULT_PROMPT_TEMPLATES) {
      expect(tpl.label.trim().length).toBeGreaterThan(0)
      expect(tpl.prompt.trim().length).toBeGreaterThan(10)
    }
  })

  it("workflow-steps.json 15 条工作流 / 73 步全部 composed=true，严格遵守主指令→场景→姿态顺序", () => {
    const file = resolve(process.cwd(), "../db/seed/workflow-steps.json")
    const data = JSON.parse(readFileSync(file, "utf8")) as SeedJson
    expect(data.workflows).toHaveLength(15)

    let total = 0
    let withInstr = 0
    let sceneOnly = 0
    for (const wf of data.workflows) {
      for (const s of wf.steps) {
        total += 1
        expect(s.recovered.composed).toBe(true)
        expect(s.recovered.sceneCandidates.length).toBeGreaterThan(0)
        expect(s.recovered.poseCandidates.length).toBeGreaterThan(0)
        const prompt = composePrompt({
          step: { recovered: s.recovered },
          seed: `${wf.id}:${s.stepId}`,
        })
        expect(prompt.trim().length).toBeGreaterThan(0)
        if (s.recovered.instruction) {
          withInstr += 1
          expect(prompt.startsWith(s.recovered.instruction.trim())).toBe(true)
        } else {
          sceneOnly += 1
        }
      }
    }
    expect(total).toBe(73)
    expect(withInstr).toBe(64)
    expect(sceneOnly).toBe(9)
  })
})
