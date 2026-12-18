import { createHmac } from "node:crypto"
import type { ImageSize } from "@moto/shared"
import { CircuitBreaker } from "./circuit-breaker"
import { ProviderError, type GenRequest, type GenResult, type Provider } from "./types"

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function base64UrlJson(obj: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64url")
}

/**
 * 签发可灵 Kling API 专用 HS256 JWT（PRD §8.2：非静态 Bearer Key，须用 AK/SK 现签 JWT）。
 */
export function signKlingJwt(
  ak: string,
  sk: string,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const header = base64UrlJson({ alg: "HS256", typ: "JWT" })
  const payload = base64UrlJson({
    iss: ak,
    exp: nowSec + 1800,
    nbf: nowSec - 5,
  })
  const signingInput = `${header}.${payload}`
  const signature = createHmac("sha256", sk).update(signingInput).digest("base64url")
  return `${signingInput}.${signature}`
}

interface KlingSubmitResponse {
  code?: number
  message?: string
  data?: {
    task_id?: string
    task_status?: string
  }
}

interface KlingPollResponse {
  code?: number
  message?: string
  data?: {
    task_id?: string
    task_status?: string
    task_status_msg?: string
    task_result?: {
      images?: Array<{ index?: number; url?: string }>
    }
  }
}

/**
 * 快手可灵 Kling（HS256 JWT + 异步提交与轮询，T20）。
 *   - POST {base}/v1/images/generations
 *   - GET  {base}/v1/images/generations/{task_id}
 */
export class KlingProvider implements Provider {
  readonly id = "kling"
  readonly kind = "cn" as const
  readonly caps = { t2i: true, imageEdit: true, maxRef: 1 }

  private readonly price: Record<ImageSize, number> = { "1K": 0.18, "2K": 0.25, "4K": 0.5 }
  private readonly base: string
  private readonly ak: string
  private readonly sk: string
  private readonly model: string
  private readonly timeoutMs: number
  private readonly pollIntervalMs: number
  private readonly breaker: CircuitBreaker
  private readonly sleep: (ms: number) => Promise<void>

  constructor(
    base: string,
    ak: string,
    sk: string,
    options?: {
      model?: string
      timeoutMs?: number
      pollIntervalMs?: number
      breaker?: CircuitBreaker
      sleep?: (ms: number) => Promise<void>
    },
  ) {
    this.base = base.replace(/\/+$/, "")
    this.ak = ak
    this.sk = sk
    this.model = options?.model ?? process.env.KLING_MODEL ?? "kling-v2"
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

  private authHeaders(): Record<string, string> {
    return {
      Authorization: `Bearer ${signKlingJwt(this.ak, this.sk)}`,
      "Content-Type": "application/json",
    }
  }

  async generate(req: GenRequest): Promise<GenResult> {
    const body: Record<string, unknown> = {
      model_name: this.model,
      prompt: req.prompt,
      aspect_ratio: req.ratio,
      n: req.count,
      ...(req.negativePrompt ? { negative_prompt: req.negativePrompt } : {}),
    }
    if (req.refImages[0]) {
      body.image = req.refImages[0]
      body.image_reference = "subject"
    }

    const t0 = Date.now()
    const deadline = t0 + this.timeoutMs

    let submitRes: Response
    try {
      submitRes = await fetch(`${this.base}/v1/images/generations`, {
        method: "POST",
        headers: this.authHeaders(),
        body: JSON.stringify(body),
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

    const submitData = (await submitRes.json()) as KlingSubmitResponse
    const taskId = submitData.data?.task_id
    if ((submitData.code !== undefined && submitData.code !== 0) || !taskId) {
      this.breaker.recordFailure()
      throw new ProviderError(
        this.id,
        String(submitData.code ?? "NO_TASK_ID"),
        submitData.message ?? JSON.stringify(submitData).slice(0, 300),
        false,
      )
    }

    while (Date.now() < deadline) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) break

      let pollRes: Response
      try {
        pollRes = await fetch(`${this.base}/v1/images/generations/${encodeURIComponent(taskId)}`, {
          method: "GET",
          headers: this.authHeaders(),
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

      const pollData = (await pollRes.json()) as KlingPollResponse
      if (pollData.code !== undefined && pollData.code !== 0) {
        this.breaker.recordFailure()
        throw new ProviderError(this.id, String(pollData.code), pollData.message ?? "Kling API error", false)
      }

      const status = (pollData.data?.task_status ?? "").toLowerCase()
      if (status === "succeed") {
        const urls = (pollData.data?.task_result?.images ?? [])
          .map((img) => img.url)
          .filter((u): u is string => typeof u === "string" && u.length > 0)
        if (urls.length === 0) {
          this.breaker.recordFailure()
          throw new ProviderError(this.id, "EMPTY_RESULT", JSON.stringify(pollData).slice(0, 300), false)
        }
        this.breaker.recordSuccess()
        return {
          urls,
          provider: this.id,
          model: this.model,
          costCny: this.estimateCost(req, urls.length),
          latencyMs: Date.now() - t0,
          providerTaskId: taskId,
          raw: pollData,
        }
      }

      if (status === "failed") {
        this.breaker.recordFailure()
        throw new ProviderError(
          this.id,
          "TASK_FAILED",
          pollData.data?.task_status_msg ?? "Kling task failed",
          false,
        )
      }

      await this.sleep(Math.min(this.pollIntervalMs, Math.max(0, deadline - Date.now())))
    }

    this.breaker.recordFailure()
    throw new ProviderError(this.id, "TIMEOUT", `Kling poll timeout for task ${taskId}`, true)
  }
}
