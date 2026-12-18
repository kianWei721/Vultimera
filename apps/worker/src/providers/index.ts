import { WORKER_RETRY_ATTEMPTS, WORKER_RETRY_BACKOFF_MS } from "@moto/shared"
import { ArkProvider } from "./ark"
import { CircuitBreaker, type BreakerSnapshot } from "./circuit-breaker"
import { DashScopeProvider } from "./dashscope"
import { HunyuanProvider } from "./hunyuan"
import { KlingProvider, signKlingJwt } from "./kling"
import { RelayProvider } from "./relay"
import { ProviderError, type GenRequest, type GenResult, type Provider } from "./types"

export * from "./types"
export {
  ArkProvider,
  DashScopeProvider,
  KlingProvider,
  signKlingJwt,
  HunyuanProvider,
  RelayProvider,
  CircuitBreaker,
}

/** 推荐优先级：国产四家优先，中转兜底（T20 已接齐 ark / dashscope / kling / hunyuan） */
export const DEFAULT_PREFER = ["ark", "dashscope", "kling", "hunyuan", "relay"] as const

/** 从环境变量装载可用线路；缺 key 的自动跳过，不报错 */
export function loadProviders(env: NodeJS.ProcessEnv = process.env): Record<string, Provider> {
  const out: Record<string, Provider> = {}
  const arkKey = env.ARK_API_KEY?.trim()
  if (arkKey) {
    out.ark = new ArkProvider(
      env.ARK_BASE?.trim() || "https://ark.cn-beijing.volces.com/api/v3",
      arkKey,
      env.ARK_MODEL?.trim() || undefined,
    )
  }

  const dashKey = env.DASHSCOPE_API_KEY?.trim()
  if (dashKey) {
    out.dashscope = new DashScopeProvider(
      env.DASHSCOPE_BASE?.trim() || "https://dashscope.aliyuncs.com",
      dashKey,
      {
        t2iModel: env.WANX_MODEL_T2I?.trim() || undefined,
        editModel: env.WANX_MODEL_EDIT?.trim() || undefined,
      },
    )
  }

  const klingAk = env.KLING_AK?.trim()
  const klingSk = env.KLING_SK?.trim()
  if (klingAk && klingSk) {
    out.kling = new KlingProvider(
      env.KLING_BASE?.trim() || "https://api-beijing.klingai.com",
      klingAk,
      klingSk,
      { model: env.KLING_MODEL?.trim() || undefined },
    )
  }

  const hunyuanKey = env.HUNYUAN_API_KEY?.trim()
  if (hunyuanKey) {
    out.hunyuan = new HunyuanProvider(
      env.HUNYUAN_BASE?.trim() || "https://api.hunyuan.cloud.tencent.com/v1",
      hunyuanKey,
      env.HUNYUAN_MODEL?.trim() || undefined,
    )
  }

  const relayKey = env.RELAY_API_KEY?.trim()
  const relayBase = env.RELAY_BASE?.trim()
  if (relayKey && relayBase) {
    out.relay = new RelayProvider(relayBase, relayKey, env.RELAY_MODEL?.trim() || undefined)
  }
  return out
}

export interface FallbackOptions {
  prefer?: readonly string[]
  maxProviders?: number
  retriesPerProvider?: number
  backoffBaseMs?: number
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function isRetryableError(err: unknown): boolean {
  return err instanceof ProviderError && err.retryable
}

/** 单线路失败退避基数：1s + 2s = 3s，确保 5s SLA 内完成自动降级切换（T21） */
export const DEFAULT_FAILOVER_BACKOFF_MS = 1_000

/**
 * 线路路由器：能力矩阵选线 + 熔断（连续 3 次失败开 60s）+ 指数退避重试 + 5s 内自动降级。
 */
export class ProviderRouter {
  private readonly providers: Record<string, Provider>
  private readonly breakers = new Map<string, CircuitBreaker>()
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly retriesPerProvider: number
  private readonly backoffBaseMs: number
  private readonly onHealthChange?: (providerId: string, healthy: boolean) => void

  constructor(
    providers: Record<string, Provider>,
    options?: {
      now?: () => number
      sleep?: (ms: number) => Promise<void>
      retriesPerProvider?: number
      backoffBaseMs?: number
      breakerThreshold?: number
      breakerCooldownMs?: number
      onHealthChange?: (providerId: string, healthy: boolean) => void
    },
  ) {
    this.providers = providers
    this.now = options?.now ?? (() => Date.now())
    this.sleep = options?.sleep ?? defaultSleep
    this.retriesPerProvider = options?.retriesPerProvider ?? WORKER_RETRY_ATTEMPTS
    this.backoffBaseMs =
      options?.backoffBaseMs ?? Math.min(WORKER_RETRY_BACKOFF_MS, DEFAULT_FAILOVER_BACKOFF_MS)
    this.onHealthChange = options?.onHealthChange

    for (const id of Object.keys(providers)) {
      this.breakers.set(
        id,
        new CircuitBreaker({
          threshold: options?.breakerThreshold,
          cooldownMs: options?.breakerCooldownMs,
          now: this.now,
        }),
      )
    }
  }

  private getBreaker(id: string): CircuitBreaker {
    let b = this.breakers.get(id)
    if (!b) {
      b = new CircuitBreaker({ now: this.now })
      this.breakers.set(id, b)
    }
    return b
  }

  healthReport(): Record<string, BreakerSnapshot & { providerHealthy: boolean }> {
    const report: Record<string, BreakerSnapshot & { providerHealthy: boolean }> = {}
    for (const [id, p] of Object.entries(this.providers)) {
      report[id] = { ...this.getBreaker(id).snapshot(), providerHealthy: p.healthy() }
    }
    return report
  }

  /** 按能力矩阵与健康度筛选候选线路（自动补齐其余健康备用线路） */
  selectCandidates(
    req: GenRequest,
    options?: { prefer?: readonly string[]; maxProviders?: number },
  ): Provider[] {
    const basePrefer = options?.prefer && options.prefer.length > 0 ? options.prefer : DEFAULT_PREFER
    const maxProviders = options?.maxProviders ?? DEFAULT_PREFER.length
    const orderedIds = [...new Set([...basePrefer, ...DEFAULT_PREFER, ...Object.keys(this.providers)])]

    return orderedIds
      .map((id) => this.providers[id])
      .filter((p): p is Provider => !!p && p.healthy() && this.getBreaker(p.id).isHealthy() && p.supports(req))
      .slice(0, maxProviders)
  }

  async run(
    req: GenRequest,
    options?: { prefer?: readonly string[]; maxProviders?: number },
  ): Promise<GenResult> {
    const candidates = this.selectCandidates(req, options)

    if (candidates.length === 0) {
      throw new ProviderError("router", "NO_ROUTE", "无可用线路（能力不匹配、未配置或全部熔断）", false)
    }

    let lastError: unknown = null

    for (const provider of candidates) {
      const breaker = this.getBreaker(provider.id)

      for (let attempt = 1; attempt <= this.retriesPerProvider; attempt++) {
        if (!provider.healthy() || !breaker.isHealthy()) break

        try {
          const result = await provider.generate(req)
          breaker.recordSuccess()
          this.onHealthChange?.(provider.id, true)
          return result
        } catch (err) {
          lastError = err
          const { tripped } = breaker.recordFailure()
          if (tripped) {
            this.onHealthChange?.(provider.id, false)
          }
          if (tripped || !isRetryableError(err) || attempt >= this.retriesPerProvider) {
            break
          }
          const delayMs = this.backoffBaseMs * Math.pow(2, attempt - 1)
          if (delayMs > 0) await this.sleep(delayMs)
        }
      }
    }

    if (lastError instanceof ProviderError) throw lastError
    throw new ProviderError(
      "router",
      "ALL_PROVIDERS_FAILED",
      lastError instanceof Error ? lastError.message : "全部线路执行失败",
      false,
    )
  }
}

/** 快捷路由调用（兼容旧签名） */
export async function runWithFallback(
  providers: Record<string, Provider>,
  req: GenRequest,
  prefer: readonly string[] = DEFAULT_PREFER,
  maxProviders = 3,
): Promise<GenResult> {
  const router = new ProviderRouter(providers)
  return router.run(req, { prefer, maxProviders })
}
