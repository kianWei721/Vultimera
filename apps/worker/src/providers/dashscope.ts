import { computeWH, type ImageSize } from "@moto/shared"
import { CircuitBreaker } from "./circuit-breaker"
import { ProviderError, type GenRequest, type GenResult, type Provider } from "./types"

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

interface DashScopeSubmitResponse {
  output?: { task_id?: string; task_status?: string }
  code?: string
  message?: string
}

interface DashScopePollResponse {
  output?: {
    task_id?: string
    task_status?: string
    code?: string
    message?: string
    results?: Array<{ url?: string; code?: string; message?: string }>
  }
  code?: string
  message?: string
}

/**
 * 阿里云百炼通义万相 DashScope（异步提交 + 轮询 /api/v1/tasks/{id}，T20）。
 *   - 文生图：wanx2.1-t2i-turbo → POST /api/v1/services/aigc/text2image/image-synthesis
 *   - 图生图：wanx2.1-imageedit → POST /api/v1/services/aigc/image2image/image-synthesis
 *   - 鉴权：Authorization: Bearer {apiKey} + X-DashScope-Async: enable
 */
export class DashScopeProvider implements Provider {
  readonly id = "dashscope"
  readonly kind = "cn" as const
  readonly caps = { t2i: true, imageEdit: true, maxRef: 1 }

  private readonly price: Record<ImageSize, number> = { "1K": 0.14, "2K": 0.2, "4K": 0.4 }
  private readonly base: string
  private readonly apiKey: string
  private readonly t2iModel: string
  private readonly editModel: string
  private readonly timeoutMs: number
  private readonly pollIntervalMs: number
  private readonly breaker: CircuitBreaker
  private readonly sleep: (ms: number) => Promise<void>

  constructor(
    base: string,
    apiKey: string,
    options?: {
      t2iModel?: string
      editModel?: string
      timeoutMs?: number
      pollIntervalMs?: number
      breaker?: CircuitBreaker
      sleep?: (ms: number) => Promise<void>
    },
  ) {
    this.base = base.replace(/\/+$/, "")
    this.apiKey = apiKey
    this.t2iModel = options?.t2iModel ?? process.env.WANX_MODEL_T2I ?? "wanx2.1-t2i-turbo"
    this.editModel = options?.editModel ?? process.env.WANX_MODEL_EDIT ?? "wanx2.1-imageedit"
    this.timeoutMs = options?.timeoutMs ?? 180_000
    this.pollIntervalMs = options?.pollIntervalMs ?? 2_000
    this.breaker = options?.breaker ?? new CircuitBreaker()
    this.sleep = options?.sleep ?? defaultSleep
  }

  healthy(): boolean {
    return this.breaker.isHealthy()
  }

  supports(req: GenRequest): boolean {
    if (req.refImages.length > 0) return this.caps.imageEdit && req.refImages.length <= this.caps.maxRef
    return this.caps.t2i
  }

  estimateCost(req: GenRequest, images: number): number {
    return Number((this.price[req.size] * images).toFixed(4))
  }

  async generate(req: GenRequest): Promise<GenResult> {
    const { w, h } = computeWH(req.ratio, req.size)
    const isEdit = req.refImages.length > 0
    const model = isEdit ? this.editModel : this.t2iModel
    const endpoint = isEdit
      ? `${this.base}/api/v1/services/aigc/image2image/image-synthesis`
      : `${this.base}/api/v1/services/aigc/text2image/image-synthesis`

    const input: Record<string, unknown> = isEdit
      ? {
          function: "stylization_all",
          prompt: req.prompt,
          base_image_url: req.refImages[0],
        }
      : {
          prompt: req.prompt,
          ...(req.negativePrompt ? { negative_prompt: req.negativePrompt } : {}),
        }

    const parameters: Record<string, unknown> = {
      n: req.count,
      watermark: req.watermark ?? false,
      ...(isEdit ? {} : { size: `${w}*${h}` }),
      ...(req.seed != null ? { seed: req.seed } : {}),
    }

    const t0 = Date.now()
    const deadline = t0 + this.timeoutMs

    let submitRes: Response
    try {
      submitRes = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          "X-DashScope-Async": "enable",
        },
        body: JSON.stringify({ model, input, parameters }),
        signal: AbortSignal.timeout(Math.min(30_000, this.timeoutMs)),
      })
    } catch (err) {
      this.breaker.recordFailure()
      const isTimeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")
      throw new ProviderError(
        this.id,
        isTimeout ? "TIMEOUT" : "NETWORK",
        err instanceof Error ? err.message : String(err),
        true,
      )
    }

    if (!submitRes.ok) {
      this.breaker.recordFailure()
      const retryable = [408, 429, 500, 502, 503, 504].includes(submitRes.status)
      throw new ProviderError(
        this.id,
        String(submitRes.status),
        (await submitRes.text()).slice(0, 300),
        retryable,
      )
    }

    const submitData = (await submitRes.json()) as DashScopeSubmitResponse
    const taskId = submitData.output?.task_id
    if (!taskId) {
      this.breaker.recordFailure()
      throw new ProviderError(
        this.id,
        submitData.code ?? "NO_TASK_ID",
        submitData.message ?? JSON.stringify(submitData).slice(0, 300),
        false,
      )
    }

    while (Date.now() < deadline) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) break

      let pollRes: Response
      try {
        pollRes = await fetch(`${this.base}/api/v1/tasks/${encodeURIComponent(taskId)}`, {
          method: "GET",
          headers: { Authorization: `Bearer ${this.apiKey}` },
          signal: AbortSignal.timeout(Math.min(20_000, remaining)),
        })
      } catch (err) {
        this.breaker.recordFailure()
        const isTimeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")
        throw new ProviderError(
          this.id,
          isTimeout ? "TIMEOUT" : "NETWORK",
          err instanceof Error ? err.message : String(err),
          true,
        )
      }

      if (!pollRes.ok) {
        this.breaker.recordFailure()
        const retryable = [408, 429, 500, 502, 503, 504].includes(pollRes.status)
        throw new ProviderError(
          this.id,
          String(pollRes.status),
          (await pollRes.text()).slice(0, 300),
          retryable,
        )
      }

      const pollData = (await pollRes.json()) as DashScopePollResponse
      const status = (pollData.output?.task_status ?? "").toUpperCase()

      if (status === "SUCCEEDED") {
        const urls = (pollData.output?.results ?? [])
          .map((r) => r.url)
          .filter((u): u is string => typeof u === "string" && u.length > 0)
        if (urls.length === 0) {
          this.breaker.recordFailure()
          throw new ProviderError(this.id, "EMPTY_RESULT", JSON.stringify(pollData).slice(0, 300), false)
        }
        this.breaker.recordSuccess()
        return {
          urls,
          provider: this.id,
          model,
          costCny: this.estimateCost(req, urls.length),
          latencyMs: Date.now() - t0,
          providerTaskId: taskId,
          raw: pollData,
        }
      }

      if (status === "FAILED" || status === "CANCELED") {
        this.breaker.recordFailure()
        throw new ProviderError(
          this.id,
          pollData.output?.code ?? status,
          pollData.output?.message ?? pollData.message ?? "DashScope task failed",
          false,
        )
      }

      await this.sleep(Math.min(this.pollIntervalMs, Math.max(0, deadline - Date.now())))
    }

    this.breaker.recordFailure()
    throw new ProviderError(this.id, "TIMEOUT", `DashScope poll timeout for task ${taskId}`, true)
  }
}
