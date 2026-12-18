import { describe, expect, it } from "vitest"
import { getGenerateSubmission } from "../lib/generate-idempotency"

const payload = { prompt: "示例提示词", aspectRatio: "3:4", referenceUrls: ["https://example.test/photo.webp"] }

describe("N10 生成提交幂等键", () => {
  it("同一载荷重试时复用幂等键", () => {
    const first = getGenerateSubmission(null, payload)
    const retry = getGenerateSubmission(first, { ...payload, referenceUrls: [...payload.referenceUrls] })

    expect(retry.idemKey).toBe(first.idemKey)
  })

  it.each([
    { ...payload, prompt: "修改后的提示词" },
    { ...payload, aspectRatio: "1:1" },
    { ...payload, referenceUrls: [] },
  ])("修改实际请求内容后生成新键（%o）", (updated) => {
    const first = getGenerateSubmission(null, payload)
    const next = getGenerateSubmission(first, updated)

    expect(next.idemKey).not.toBe(first.idemKey)
  })

  it("上次提交确认后，相同载荷可再次生成", () => {
    const first = getGenerateSubmission(null, payload)
    const next = getGenerateSubmission(null, payload)

    expect(next.idemKey).not.toBe(first.idemKey)
  })
})
