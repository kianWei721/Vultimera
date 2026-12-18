import type { AspectRatio, ImageSize } from "@moto/shared"

export interface GenRequest {
  prompt: string
  negativePrompt?: string
  refImages: string[]
  ratio: AspectRatio
  size: ImageSize
  count: number
  seed?: number
  watermark?: boolean
  tenantId?: string
  taskId?: string
  modelId?: string
  routeId?: string
}

export interface GenResult {
  urls: string[]
  provider: string
  model: string
  costCny: number
  latencyMs: number
  providerTaskId?: string
  raw: unknown
}

export interface Provider {
  readonly id: string
  readonly kind: "cn" | "overseas" | "relay"
  readonly caps: { t2i: boolean; imageEdit: boolean; maxRef: number }
  supports(req: GenRequest): boolean
  healthy(): boolean
  generate(req: GenRequest): Promise<GenResult>
  /** 单张/整批成本（元），用于 generation_costs 回写 */
  estimateCost(req: GenRequest, images: number): number
}

export interface GenerateJobPayload {
  kind?: "generate"
  taskId: string
  tenantId: string
  userId: string
  prefer?: string[]
  avgModelSeconds?: number
  request: GenRequest
}

export interface WorkflowStepJobPayload {
  kind: "workflow-step"
  taskId: string
  tenantId: string
  userId: string
  workflowId: string
  stepId: string
  workflowRunId: string
  userPrompt?: string | null
  userRefUrls: string[]
  aspectRatio?: AspectRatio
  prefer?: string[]
  avgModelSeconds?: number
}

export type GenerationQueuePayload = GenerateJobPayload | WorkflowStepJobPayload

export class ProviderError extends Error {
  // 显式声明字段，不用 TS 参数属性，保证 strip-only 运行时可用
  readonly provider: string
  readonly code: string
  readonly retryable: boolean

  constructor(provider: string, code: string, message: string, retryable = false) {
    super(`[${provider}] ${code}: ${message}`)
    this.name = "ProviderError"
    this.provider = provider
    this.code = code
    this.retryable = retryable
  }
}
