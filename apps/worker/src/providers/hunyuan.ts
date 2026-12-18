import { computeWH, type ImageSize } from "@moto/shared"
import { CircuitBreaker } from "./circuit-breaker"
import { ProviderError, type GenRequest, type GenResult, type Provider } from "./types"

/**
 * 腾讯混元 Hunyuan · hunyuan-image-3.0（OpenAI 兼容同步接口，T20）。
 * POST {base}/images/generations
 */
export class HunyuanProvider implements Provider {
  readonly id = "hunyuan"
  readonly kind = "cn" as const
  readonly caps = { t2i: true, imageEdit: true, maxRef: 2 }

  private readonly price: Record<ImageSize, number> = { "1K": 0.16, "2K": 0.22, "4K": 0.45 }
  private readonly base: string
  private readonly apiKey: string
  private readonly model: string
  private readonly timeoutMs: number
  private readonly breaker: CircuitBreaker

  constructor(
    base: string,
    apiKey: string,
    model = process.env.HUNYUAN_MODEL ?? "hunyuan-image-3.0",
    timeoutMs = 180_000,
    breaker = new CircuitBreaker(),
  ) {
    this.base = base.replace(/\/+$/, "")
    this.apiKey = apiKey
    this.model = model
    this.timeoutMs = timeoutMs
    this.breaker = breaker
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
    const body: Record<string, unknown> = {
      model: this.model,
      prompt: req.negativePrompt ? `${req.prompt}\n\n禁止出现：${req.negativePrompt}` : req.prompt,
      size: `${w}x${h}`,
      n: req.count,
      response_format: "url",
      ...(req.seed != null ? { seed: req.seed } : {}),
    }
    if (req.refImages.length === 1) body.image = req.refImages[0]
    if (req.refImages.length > 1) body.image = req.refImages

    const t0 = Date.now()
    let res: Response
    try {
      res = await fetch(`${this.base}/images/generations`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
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

    if (!res.ok) {
      this.breaker.recordFailure()
      const retryable = [408, 429, 500, 502, 503, 504].includes(res.status)
      throw new ProviderError(this.id, String(res.status), (await res.text()).slice(0, 300), retryable)
    }

    const data = (await res.json()) as {
      id?: string
      data?: Array<{ url?: string; b64_json?: string }>
    }
    const urls = (data.data ?? [])
      .map((d) => d.url ?? (d.b64_json ? `data:image/png;base64,${d.b64_json}` : undefined))
      .filter((u): u is string => typeof u === "string" && u.length > 0)

    if (urls.length === 0) {
      this.breaker.recordFailure()
      throw new ProviderError(this.id, "EMPTY_RESULT", JSON.stringify(data).slice(0, 300), false)
    }

    this.breaker.recordSuccess()
    return {
      urls,
      provider: this.id,
      model: this.model,
      costCny: this.estimateCost(req, urls.length),
      latencyMs: Date.now() - t0,
      providerTaskId: data.id,
      raw: data,
    }
  }
}
