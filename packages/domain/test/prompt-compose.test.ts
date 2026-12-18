import { describe, expect, it } from "vitest"
import { composePrompt } from "../src/prompt-compose"

const step = {
  recovered: {
    instruction: "将图二的创口替换到图一人物脸上",
    sceneCandidates: ["在手术室内", "在面诊办公室"],
    poseCandidates: ["人物靠坐在沙发上"],
    composed: true,
  },
}

describe("composePrompt", () => {
  it("顺序必须是 主指令 → 场景 → 姿态", () => {
    const out = composePrompt({ step: step as never, seed: "task-1" })
    const lines = out.split("\n\n")
    expect(lines[0]).toBe("将图二的创口替换到图一人物脸上")
    expect(lines[1]).toMatch(/^在/)
    expect(lines[2]).toBe("人物靠坐在沙发上")
  })

  it("同 seed 结果可复现", () => {
    expect(composePrompt({ step: step as never, seed: "x" }))
      .toBe(composePrompt({ step: step as never, seed: "x" }))
  })

  it("不同 seed 会换场景", () => {
    const a = composePrompt({ step: step as never, seed: "a" })
    const b = composePrompt({ step: step as never, seed: "b" })
    expect(a).not.toBe(b)
  })

  it("用户补充提示词拼在最末", () => {
    const out = composePrompt({ step: step as never, seed: "s", userPrompt: "加强毛孔细节" })
    expect(out.endsWith("加强毛孔细节")).toBe(true)
  })

  it("没有 instruction 时只拼场景姿态（scene-only 步骤）", () => {
    const s = { recovered: { instruction: null, sceneCandidates: ["在客厅"], poseCandidates: [], composed: true } }
    expect(composePrompt({ step: s as never, seed: "1" })).toBe("在客厅")
  })
})
