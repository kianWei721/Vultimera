import { describe, expect, it, vi } from "vitest"
import { processGenerateJob } from "../src/jobs/generate"
import { embedAigcMetadata, extractAigcMetadata } from "../src/lib/aigc-tag"
import type { GenResult, ProviderRouter } from "../src/providers"

describe("T22 Worker 内容安全守卫与 AIGC 标识", () => {
  it("敏感词 prompt 在 Worker 层被前置拦截，绝不调用上游 Provider 且自动退款", async () => {
    const runSpy = vi.fn<ProviderRouter["run"]>(async () => ({
      urls: ["https://cdn.test/should-not-run.webp"],
      provider: "ark",
      model: "m",
      costCny: 0.3,
      latencyMs: 10,
      raw: {},
    } satisfies GenResult))

    const failSpy = vi.fn(async () => ({ alreadyTerminal: false, refunded: true }))
    const store = {
      markProgress: vi.fn(async () => true),
      completeWithSettlement: vi.fn(async () => ({ alreadyTerminal: false, assetIds: [] })),
      failWithRefund: failSpy,
    }

    await expect(
      processGenerateJob(
        {
          taskId: "t-blocked",
          tenantId: "11111111-1111-4111-8111-111111111111",
          userId: "22222222-2222-4222-8222-222222222222",
          request: {
            prompt: "生成色情裸体图像",
            refImages: [],
            ratio: "3:4",
            size: "2K",
            count: 1,
          },
        },
        { router: { run: runSpy }, store },
      ),
    ).rejects.toThrow(/CONTENT_BLOCKED/)

    // 关键验收：绝未调用任何上游 Provider，且触发失败退款
    expect(runSpy).not.toHaveBeenCalled()
    expect(failSpy).toHaveBeenCalledOnce()
  })

  it("Worker aigc-tag 导出支持为产出图注入并提取 AIGC 标识", () => {
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=",
      "base64",
    )
    const tagged = embedAigcMetadata(new Uint8Array(png), {
      produceId: "asset-worker-1",
      taskId: "task-worker-1",
    })
    const meta = extractAigcMetadata(tagged)
    expect(meta?.AIGC).toBe("AI-Generated")
    expect(meta?.ProduceID).toBe("asset-worker-1")
  })
})
