import { describe, expect, it } from "vitest"
import {
  CircuitBreaker,
  ProviderError,
  ProviderRouter,
  type GenRequest,
  type GenResult,
  type Provider,
} from "../src/providers"

const BASE_REQ: GenRequest = {
  prompt: "医美人像测试",
  refImages: [],
  ratio: "3:4",
  size: "2K",
  count: 1,
}

function makeProvider(
  id: string,
  handler: (req: GenRequest, callIndex: number) => Promise<GenResult>,
  caps = { t2i: true, imageEdit: true, maxRef: 4 },
): Provider & { calls: number } {
  const obj: Provider & { calls: number } = {
    id,
    kind: id === "relay" ? "relay" : "cn",
    caps,
    calls: 0,
    healthy: () => true,
    supports: (req) => (req.refImages.length > 0 ? caps.imageEdit && req.refImages.length <= caps.maxRef : caps.t2i),
    estimateCost: (_req, n) => 0.3 * n,
    generate: async (req) => {
      obj.calls += 1
      return handler(req, obj.calls)
    },
  }
  return obj
}

function okResult(provider: string): GenResult {
  return {
    urls: [`https://cdn.test/${provider}/1.webp`],
    provider,
    model: `${provider}-v1`,
    costCny: 0.3,
    latencyMs: 120,
    raw: {},
  }
}

describe("CircuitBreaker（连续 3 次失败熔断 60s）", () => {
  it("前 2 次保持健康，第 3 次熔断 60s，期满自动恢复", () => {
    let clock = 1_000_000
    const cb = new CircuitBreaker({ now: () => clock })

    expect(cb.isHealthy()).toBe(true)
    expect(cb.recordFailure().tripped).toBe(false)
    expect(cb.isHealthy()).toBe(true)
    expect(cb.recordFailure().tripped).toBe(false)
    expect(cb.isHealthy()).toBe(true)

    const third = cb.recordFailure()
    expect(third.tripped).toBe(true)
    expect(cb.isHealthy()).toBe(false)

    clock += 59_999
    expect(cb.isHealthy()).toBe(false)

    clock += 1
    expect(cb.isHealthy()).toBe(true)

    cb.recordFailure()
    cb.recordSuccess()
    expect(cb.snapshot().errStreak).toBe(0)
  })
})

describe("ProviderRouter（退避重试 3 次 + 熔断降级 + 能力路由）", () => {
  it("可重试异常按指数退避重试，第 3 次成功", async () => {
    const delays: number[] = []
    const ark = makeProvider("ark", async (_req, call) => {
      if (call < 3) throw new ProviderError("ark", "502", "bad gateway", true)
      return okResult("ark")
    })

    const router = new ProviderRouter(
      { ark },
      { backoffBaseMs: 100, retriesPerProvider: 3, sleep: async (ms) => { delays.push(ms) } },
    )
    const res = await router.run(BASE_REQ, { prefer: ["ark"] })
    expect(res.provider).toBe("ark")
    expect(ark.calls).toBe(3)
    expect(delays).toEqual([100, 200])
  })

  it("主线路连续 3 次失败触发 60s 熔断并自动降级到备用线路；冷却期内直接跳过主线路", async () => {
    let clock = 5_000_000
    const ark = makeProvider("ark", async () => {
      throw new ProviderError("ark", "503", "upstream down", true)
    })
    const relay = makeProvider("relay", async () => okResult("relay"), { t2i: true, imageEdit: true, maxRef: 6 })

    const router = new ProviderRouter(
      { ark, relay },
      { now: () => clock, backoffBaseMs: 10, retriesPerProvider: 3, sleep: async () => {} },
    )

    const first = await router.run(BASE_REQ, { prefer: ["ark", "relay"] })
    expect(first.provider).toBe("relay")
    expect(ark.calls).toBe(3)
    expect(router.healthReport().ark?.healthy).toBe(false)

    // 冷却期内第二次请求应直接跳过 ark
    clock += 10_000
    const second = await router.run(BASE_REQ, { prefer: ["ark", "relay"] })
    expect(second.provider).toBe("relay")
    expect(ark.calls).toBe(3)
    expect(relay.calls).toBe(2)

    // 满 60s 后 ark 恢复探测
    clock += 50_000
    expect(router.healthReport().ark?.healthy).toBe(true)
  })

  it("按能力矩阵过滤（参考图超限自动选支持 6 张的线路），无可用线路抛 NO_ROUTE", async () => {
    const ark = makeProvider("ark", async () => okResult("ark"), { t2i: true, imageEdit: true, maxRef: 4 })
    const relay = makeProvider("relay", async () => okResult("relay"), { t2i: true, imageEdit: true, maxRef: 6 })
    const router = new ProviderRouter({ ark, relay }, { sleep: async () => {} })

    const reqWith5Refs: GenRequest = { ...BASE_REQ, refImages: ["u1", "u2", "u3", "u4", "u5"] }
    const res = await router.run(reqWith5Refs, { prefer: ["ark", "relay"] })
    expect(res.provider).toBe("relay")
    expect(ark.calls).toBe(0)

    const emptyRouter = new ProviderRouter({}, { sleep: async () => {} })
    await expect(emptyRouter.run(BASE_REQ)).rejects.toMatchObject({ code: "NO_ROUTE", retryable: false })
  })
})
