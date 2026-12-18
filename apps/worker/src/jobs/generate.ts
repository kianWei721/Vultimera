/**
 * 生成任务执行器（T06）。
 *
 * 严格推进 7 态状态机（铁律 ⑤）：
 *   queued → preparing → submitting → running → saving → downloadingResult → finished
 * 失败/超时路径：
 *   - 可重试异常且 BullMQ 仍有剩余重试次数：抛出让队列退避重试
 *   - 不可重试或重试耗尽：写 tasks.status = failed|timeout + error_code + 幂等退款
 */
import { UnrecoverableError } from "bullmq"
import { classifyTaskFailure, computeTaskTimeoutMs } from "@moto/domain"
import { completeTaskWithSettlement, failTaskWithRefund, markTaskProgress } from "@moto/db"
import { guardPromptBeforeUpstream, resolveVisibleWatermarkFlag } from "../lib/guard"
import { ProviderError, ProviderRouter, type GenResult, type GenerateJobPayload } from "../providers"

export interface GenerateJobStore {
  markProgress: typeof markTaskProgress
  completeWithSettlement: typeof completeTaskWithSettlement
  failWithRefund: typeof failTaskWithRefund
}

export interface GenerateJobDeps {
  router: Pick<ProviderRouter, "run">
  store?: GenerateJobStore
  /** 允许测试覆盖单次任务超时阈值 */
  timeoutMs?: number
}

export interface JobAttemptContext {
  attemptsMade: number
  maxAttempts: number
}

export interface GenerateJobOutcome {
  taskId: string
  provider: string
  model: string
  urls: string[]
  assetIds: string[]
  costCny: number
  latencyMs: number
}

const defaultStore: GenerateJobStore = {
  markProgress: markTaskProgress,
  completeWithSettlement: completeTaskWithSettlement,
  failWithRefund: failTaskWithRefund,
}

function validatePayload(payload: GenerateJobPayload): void {
  if (!payload?.taskId || !payload.tenantId || !payload.userId || !payload.request?.prompt?.trim()) {
    throw new ProviderError("worker", "INVALID_JOB", "任务载荷缺少必要字段（taskId/tenantId/userId/prompt）", false)
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new ProviderError("worker", "TIMEOUT", `生成任务超时（>${timeoutMs}ms）`, true))
    }, timeoutMs)
    promise.then(
      (val) => {
        if (timer) clearTimeout(timer)
        resolve(val)
      },
      (err) => {
        if (timer) clearTimeout(timer)
        reject(err)
      },
    )
  })
}

export async function processGenerateJob(
  payload: GenerateJobPayload,
  deps: GenerateJobDeps,
  ctx: JobAttemptContext = { attemptsMade: 0, maxAttempts: 1 },
): Promise<GenerateJobOutcome> {
  const store = deps.store ?? defaultStore

  try {
    validatePayload(payload)

    const { taskId, tenantId, request, prefer, avgModelSeconds } = payload
    const timeoutMs = deps.timeoutMs ?? computeTaskTimeoutMs(avgModelSeconds)

    // 1. preparing + 内容安全前置二次防线（命中敏感词直接阻断，绝不上游）
    await store.markProgress(tenantId, taskId, "preparing", { startedAt: new Date() })
    guardPromptBeforeUpstream(request.prompt, request.negativePrompt)

    const effectiveRequest = {
      ...request,
      watermark: resolveVisibleWatermarkFlag(request.watermark),
    }

    // 2. submitting
    await store.markProgress(tenantId, taskId, "submitting")

    // 3. running（调用模型路由，受卡死超时保护）
    await store.markProgress(tenantId, taskId, "running")
    const result: GenResult = await withTimeout(deps.router.run(effectiveRequest, { prefer }), timeoutMs)

    // 4. saving
    await store.markProgress(tenantId, taskId, "saving", {
      providerTask: result.providerTaskId,
    })

    // 5. downloadingResult（T11 接对象存储后在此下载转存 WebP；T06 先落结果地址并进入结算）
    await store.markProgress(tenantId, taskId, "downloadingResult")

    // 6. finished（原子写 assets + generation_costs + 结算积分 + tasks.status=finished）
    const settled = await store.completeWithSettlement(tenantId, taskId, {
      providerId: result.provider,
      modelId: result.model,
      imageSize: request.size,
      urls: result.urls,
      costCny: result.costCny,
      latencyMs: result.latencyMs,
      providerTask: result.providerTaskId,
    })

    return {
      taskId,
      provider: result.provider,
      model: result.model,
      urls: result.urls,
      assetIds: settled.assetIds,
      costCny: result.costCny,
      latencyMs: result.latencyMs,
    }
  } catch (err) {
    const classified = classifyTaskFailure(err)
    const isLastAttempt = ctx.attemptsMade + 1 >= ctx.maxAttempts
    const shouldRetryInQueue = classified.retryable && !isLastAttempt

    if (!shouldRetryInQueue && payload?.tenantId && payload?.taskId) {
      await store.failWithRefund(payload.tenantId, payload.taskId, {
        terminalStatus: classified.terminalStatus,
        errorCode: classified.errorCode,
      })
    }

    if (!classified.retryable) {
      throw new UnrecoverableError(err instanceof Error ? err.message : classified.errorCode)
    }
    throw err
  }
}
