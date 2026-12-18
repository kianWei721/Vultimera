import { describe, expect, it } from "vitest"
import { UnrecoverableError } from "bullmq"
import { processGenerateJob, type GenerateJobStore } from "../src/jobs/generate"
import { ProviderError, type GenerateJobPayload } from "../src/providers"

const PAYLOAD: GenerateJobPayload = {
  taskId: "00000000-0000-4000-8000-000000000099",
  tenantId: "00000000-0000-4000-8000-000000000001",
  userId: "00000000-0000-4000-8000-000000000002",
  request: {
    prompt: "人像素材测试",
    refImages: ["https://cdn.test/ref.webp"],
    ratio: "3:4",
    size: "2K",
    count: 1,
  },
}

function createFakeStore() {
  const trace: string[] = []
  const failures: Array<{ terminalStatus: string; errorCode: string }> = []
  const store: GenerateJobStore = {
    markProgress: async (_tenantId, _taskId, status) => {
      trace.push(status)
      return true
    },
    completeWithSettlement: async () => {
      trace.push("finished")
      return { alreadyTerminal: false, assetIds: ["asset-1"] }
    },
    failWithRefund: async (_tenantId, _taskId, input) => {
      trace.push(input.terminalStatus)
      failures.push({ terminalStatus: input.terminalStatus, errorCode: input.errorCode })
      return { alreadyTerminal: false, refunded: true }
    },
  }
  return { store, trace, failures }
}

describe("processGenerateJob（7 态流转 + 失败退款）", () => {
  it("成功路径严格经过 preparing → submitting → running → saving → downloadingResult → finished", async () => {
    const { store, trace } = createFakeStore()
    const outcome = await processGenerateJob(PAYLOAD, {
      store,
      router: {
        run: async () => ({
          urls: ["https://cdn.test/out.webp"],
          provider: "ark",
          model: "doubao-seedream",
          costCny: 0.3,
          latencyMs: 500,
          raw: {},
        }),
      },
    })

    expect(trace).toEqual(["preparing", "submitting", "running", "saving", "downloadingResult", "finished"])
    expect(outcome.assetIds).toEqual(["asset-1"])
    expect(outcome.provider).toBe("ark")
  })

  it("不可重试失败（NO_ROUTE）立即落 failed + error_code + 退款，且抛 UnrecoverableError 不再浪费重试", async () => {
    const { store, trace, failures } = createFakeStore()
    await expect(
      processGenerateJob(
        PAYLOAD,
        {
          store,
          router: {
            run: async () => {
              throw new ProviderError("router", "NO_ROUTE", "无可用线路", false)
            },
          },
        },
        { attemptsMade: 0, maxAttempts: 3 },
      ),
    ).rejects.toBeInstanceOf(UnrecoverableError)

    expect(trace).toEqual(["preparing", "submitting", "running", "failed"])
    expect(failures).toEqual([{ terminalStatus: "failed", errorCode: "NO_ROUTE" }])
  })

  it("可重试失败在非最后一次不提前置 failed，最后一次重试耗尽后落 failed + 退款", async () => {
    const { store, failures } = createFakeStore()
    const flakyRouter = {
      run: async () => {
        throw new ProviderError("ark", "502", "bad gateway", true)
      },
    }

    await expect(
      processGenerateJob(PAYLOAD, { store, router: flakyRouter }, { attemptsMade: 0, maxAttempts: 3 }),
    ).rejects.toMatchObject({ code: "502" })
    expect(failures).toHaveLength(0)

    await expect(
      processGenerateJob(PAYLOAD, { store, router: flakyRouter }, { attemptsMade: 2, maxAttempts: 3 }),
    ).rejects.toMatchObject({ code: "502" })
    expect(failures).toEqual([{ terminalStatus: "failed", errorCode: "UPSTREAM_502" }])
  })

  it("执行超时落 timeout + error_code=TIMEOUT + 退款", async () => {
    const { store, failures } = createFakeStore()
    await expect(
      processGenerateJob(
        PAYLOAD,
        {
          store,
          timeoutMs: 30,
          router: {
            run: () => new Promise(() => {}),
          },
        },
        { attemptsMade: 2, maxAttempts: 3 },
      ),
    ).rejects.toMatchObject({ code: "TIMEOUT" })

    expect(failures).toEqual([{ terminalStatus: "timeout", errorCode: "TIMEOUT" }])
  })
})
