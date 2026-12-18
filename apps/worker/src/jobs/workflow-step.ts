/**
 * 工作流步骤执行器（T09，核心服务端引擎）。
 *
 * 严格保障：
 *   - W03：仅在 Worker 服务端读库加载 server_prompt + 三段提示词，按铁律 ① 顺序装配：
 *          serverPrompt → instruction → scene → pose → userPrompt
 *   - W04：参考图严格按内置图前置顺序装配：
 *          hiddenReferenceUrls → 上一步已确认锁定图 → 用户参考图
 *   - 铁律 ⑤：严格推进 7 态进度机，完成后写 assets + generation_costs + 结算积分 + step=awaiting_confirm
 *   - W05：失败或超时自动幂等退款并解锁 step 回到 ready
 */
import { UnrecoverableError } from "bullmq"
import type { AspectRatio, ImageSize } from "@moto/shared"
import {
  assembleStepReferences,
  assembleWorkflowPrompt,
  classifyTaskFailure,
  computeTaskTimeoutMs,
  normalizePublicInputSlots,
  parseStoredRuntimeStates,
  resolveLockedStepReferences,
  resolveRuntimeStepStates,
  transitionStepToAwaitingConfirm,
  transitionStepToFailed,
  type WorkflowStepDAGNode,
} from "@moto/domain"
import {
  completeWorkflowStepWithSettlement,
  failWorkflowStepWithRefund,
  getWorkflowRunStepStates,
  getWorkflowStepExecutionSpec,
  markTaskProgress,
  type WorkflowStepExecutionSpec,
} from "@moto/db"
import {
  ProviderError,
  ProviderRouter,
  type GenRequest,
  type GenResult,
  type WorkflowStepJobPayload,
} from "../providers"
import { guardPromptBeforeUpstream, resolveVisibleWatermarkFlag } from "../lib/guard"
import type { GenerateJobOutcome, JobAttemptContext } from "./generate"

export interface WorkflowStepJobStore {
  loadStepSpec: typeof getWorkflowStepExecutionSpec
  loadRunStepStates: typeof getWorkflowRunStepStates
  markProgress: typeof markTaskProgress
  completeStepWithSettlement: typeof completeWorkflowStepWithSettlement
  failStepWithRefund: typeof failWorkflowStepWithRefund
}

export interface WorkflowStepJobDeps {
  router: Pick<ProviderRouter, "run">
  store?: WorkflowStepJobStore
  timeoutMs?: number
}

const defaultStore: WorkflowStepJobStore = {
  loadStepSpec: getWorkflowStepExecutionSpec,
  loadRunStepStates: getWorkflowRunStepStates,
  markProgress: markTaskProgress,
  completeStepWithSettlement: completeWorkflowStepWithSettlement,
  failStepWithRefund: failWorkflowStepWithRefund,
}

function toDagNodes(spec: WorkflowStepExecutionSpec | null, fallbackStepId: string): WorkflowStepDAGNode[] {
  if (!spec) return [{ id: fallbackStepId, dependsOn: [] }]
  return spec.allSteps.map((s) => ({
    id: s.id,
    dependsOn: s.dependsOn,
    inputSlots: normalizePublicInputSlots(s.inputSlots),
  }))
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new ProviderError("worker", "TIMEOUT", `工作流步骤超时（>${timeoutMs}ms）`, true))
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

export async function processWorkflowStepJob(
  payload: WorkflowStepJobPayload,
  deps: WorkflowStepJobDeps,
  ctx: JobAttemptContext = { attemptsMade: 0, maxAttempts: 1 },
): Promise<GenerateJobOutcome> {
  const store = deps.store ?? defaultStore
  let loadedSpec: WorkflowStepExecutionSpec | null = null

  try {
    if (
      !payload?.taskId ||
      !payload.tenantId ||
      !payload.userId ||
      !payload.workflowId ||
      !payload.stepId ||
      !payload.workflowRunId
    ) {
      throw new ProviderError("worker", "INVALID_JOB", "工作流步骤任务载荷缺少必要字段", false)
    }

    const { taskId, tenantId, workflowId, stepId, workflowRunId, prefer, avgModelSeconds } = payload
    const timeoutMs = deps.timeoutMs ?? computeTaskTimeoutMs(avgModelSeconds)

    // 1. preparing：仅在服务端加载步骤提示词三段、serverPrompt 与内置参考图
    await store.markProgress(tenantId, taskId, "preparing", { startedAt: new Date() })

    loadedSpec = await store.loadStepSpec(workflowId, stepId)
    if (!loadedSpec) {
      throw new ProviderError("worker", "STEP_NOT_FOUND", `工作流步骤不存在：${workflowId}/${stepId}`, false)
    }

    const dagNodes = toDagNodes(loadedSpec, stepId)
    const targetNode = dagNodes.find((n) => n.id === stepId) ?? { id: stepId, dependsOn: [] }
    const storedRunStates = await store.loadRunStepStates(tenantId, workflowRunId)
    const runtimeStates = resolveRuntimeStepStates(dagNodes, parseStoredRuntimeStates(storedRunStates))
    const lockedRefs = resolveLockedStepReferences(targetNode, runtimeStates)

    // W03 + 铁律 ①：严格按 serverPrompt → 主指令 → 场景 → 姿态 → 用户补充 拼接
    if (payload.userPrompt) {
      guardPromptBeforeUpstream(payload.userPrompt)
    }
    const finalPrompt = assembleWorkflowPrompt({
      systemPrompt: loadedSpec.step.serverPrompt,
      instruction: loadedSpec.step.instruction,
      sceneCandidates: loadedSpec.step.sceneCandidates,
      poseCandidates: loadedSpec.step.poseCandidates,
      userPrompt: payload.userPrompt,
      seed: taskId,
    })
    if (!finalPrompt.trim()) {
      throw new ProviderError("worker", "EMPTY_PROMPT", `步骤缺少可用提示词：${workflowId}/${stepId}`, false)
    }

    // W04：严格按 hiddenReferenceUrls → 上一步锁定输出图 → 用户上传图 组装
    const finalRefs = assembleStepReferences({
      hiddenReferenceUrls: loadedSpec.step.hiddenReferenceUrls,
      lockedStepReferenceUrls: lockedRefs.map((r) => r.url),
      userReferenceUrls: payload.userRefUrls ?? [],
      maxRef: loadedSpec.routeMaxRef,
    })

    const request: GenRequest = {
      prompt: finalPrompt,
      refImages: finalRefs,
      ratio: (payload.aspectRatio ?? loadedSpec.step.aspectRatio) as AspectRatio,
      size: loadedSpec.step.imageSize as ImageSize,
      count: loadedSpec.step.generateCount,
      watermark: resolveVisibleWatermarkFlag(),
      tenantId,
      taskId,
      modelId: loadedSpec.step.modelId,
      routeId: loadedSpec.step.modelRouteId,
    }

    // 2. submitting
    await store.markProgress(tenantId, taskId, "submitting")

    // 3. running（受卡死超时保护）
    await store.markProgress(tenantId, taskId, "running")
    const result: GenResult = await withTimeout(deps.router.run(request, { prefer }), timeoutMs)

    // 4. saving
    await store.markProgress(tenantId, taskId, "saving", {
      providerTask: result.providerTaskId,
    })

    // 5. downloadingResult
    await store.markProgress(tenantId, taskId, "downloadingResult")

    // 6. finished（原子写资产 + 成本 + 扣分 + 步骤状态转 awaiting_confirm）
    const settled = await store.completeStepWithSettlement(
      tenantId,
      taskId,
      workflowRunId,
      {
        providerId: result.provider,
        modelId: result.model,
        imageSize: request.size,
        urls: result.urls,
        costCny: result.costCny,
        latencyMs: result.latencyMs,
        providerTask: result.providerTaskId,
      },
      (stored, createdAssets) =>
        transitionStepToAwaitingConfirm(
          dagNodes,
          parseStoredRuntimeStates(stored),
          stepId,
          taskId,
          createdAssets,
        ),
    )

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

    if (!shouldRetryInQueue && payload?.tenantId && payload?.taskId && payload?.workflowRunId) {
      const dagNodes = toDagNodes(loadedSpec, payload.stepId)
      await store.failStepWithRefund(
        payload.tenantId,
        payload.taskId,
        payload.workflowRunId,
        {
          terminalStatus: classified.terminalStatus,
          errorCode: classified.errorCode,
        },
        (stored) =>
          transitionStepToFailed(
            dagNodes,
            parseStoredRuntimeStates(stored),
            payload.stepId,
            payload.taskId,
            classified.terminalStatus,
            classified.errorCode,
          ),
      )
    }

    if (!classified.retryable) {
      throw new UnrecoverableError(err instanceof Error ? err.message : classified.errorCode)
    }
    throw err
  }
}
