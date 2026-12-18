import { describe, expect, it } from "vitest"
import { AppError } from "@moto/shared"
import {
  assertPromptSafe,
  checkPromptSafety,
  embedAigcMetadata,
  extractAigcMetadata,
  resolveVisibleWatermarkFlag,
} from "../src/compliance"

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=",
  "base64",
)

// 最小合法 JPEG（SOI + EOI）
const TINY_JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])

// 最小合法无损 WebP（RIFF + WEBP + VP8L 1x1）
const TINY_WEBP = Buffer.from("UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=", "base64")

describe("T22 内容安全前置与 AIGC 隐式标识元数据", () => {
  it("正常医美提示词放行，敏感词 / 违禁词（含拆字与英文）拦截并抛 400", () => {
    expect(checkPromptSafety("自然柔和棚拍光，高清写实医美鼻部人像对比").safe).toBe(true)
    expect(() => assertPromptSafe("自然柔和棚拍光，高清写实医美鼻部人像对比")).not.toThrow()

    const blockedSamples = [
      "生成色情裸体人像",
      "色 情 违 规 提示词",
      "nsfw nude portrait",
      "制造炸弹教程",
      "100%根治包治百病宣传图",
    ]
    for (const sample of blockedSamples) {
      const verdict = checkPromptSafety(sample)
      expect(verdict.safe).toBe(false)
      let caught: unknown
      try {
        assertPromptSafe(sample)
      } catch (e) {
        caught = e
      }
      expect(caught).toBeInstanceOf(AppError)
      expect((caught as AppError).status).toBe(400)
      expect((caught as AppError).code).toBe("INVALID_PARAM")
    }

    // 自定义扩展词表
    expect(checkPromptSafety("测试自定义禁词foo", ["自定义禁词"]).safe).toBe(false)
  })

  it("PNG / JPEG / WebP 均成功注入 AIGC 隐式标识且可解析复验", () => {
    for (const [label, sample] of [
      ["png", new Uint8Array(TINY_PNG)],
      ["jpeg", TINY_JPEG],
      ["webp", new Uint8Array(TINY_WEBP)],
    ] as const) {
      const tagged = embedAigcMetadata(sample, {
        contentProducer: "motoidea",
        produceId: `asset-${label}-1`,
        taskId: `task-${label}-1`,
        provider: "ark",
        model: "doubao-seedream-4-0",
      })
      expect(tagged.length).toBeGreaterThan(sample.length)

      // 格式魔数保持完好
      if (label === "png") {
        expect(tagged[0]).toBe(0x89)
        expect(tagged[1]).toBe(0x50)
      } else if (label === "jpeg") {
        expect(tagged[0]).toBe(0xff)
        expect(tagged[1]).toBe(0xd8)
        expect(tagged[2]).toBe(0xff)
        expect(tagged[3]).toBe(0xe1) // APP1 XMP
      } else {
        expect(Buffer.from(tagged.subarray(0, 4)).toString("ascii")).toBe("RIFF")
        expect(Buffer.from(tagged.subarray(8, 12)).toString("ascii")).toBe("WEBP")
        expect(Buffer.from(tagged.subarray(12, 16)).toString("ascii")).toBe("VP8X")
        // RIFF 长度字段 === total - 8
        const riffSize =
          (tagged[4]! | (tagged[5]! << 8) | (tagged[6]! << 16) | (tagged[7]! << 24)) >>> 0
        expect(riffSize + 8).toBe(tagged.length)
      }

      const extracted = extractAigcMetadata(tagged)
      expect(extracted).not.toBeNull()
      expect(extracted?.AIGC).toBe("AI-Generated")
      expect(extracted?.Label).toBe("1")
      expect(extracted?.ContentProducer).toBe("motoidea")
      expect(extracted?.ProduceID).toBe(`asset-${label}-1`)
      expect(extracted?.ReservedCode1).toBe(`task-${label}-1`)
    }
  })

  it("显式水印开关支持单次参数与环境变量配置", () => {
    expect(resolveVisibleWatermarkFlag(undefined, "false")).toBe(false)
    expect(resolveVisibleWatermarkFlag(undefined, "true")).toBe(true)
    expect(resolveVisibleWatermarkFlag(true, "false")).toBe(true)
    expect(resolveVisibleWatermarkFlag(false, "true")).toBe(false)
  })
})
