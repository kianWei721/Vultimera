import type {
  LockedStepReference,
  StepCandidateAsset,
  StepRuntimeState,
  StepState,
  StepStatus,
  TaskStatus,
  WorkflowInputSlot,
  WorkflowStepSpec,
} from "@moto/shared"

/**
 * 工作流 DAG 判定（基础版，零运行时依赖，兼容 node --experimental-strip-types）。
 *
 * 规则（对齐实测）：
 *   - 步骤 dependsOn 全部 confirmed → ready
 *   - 否则 locked
 *   - 上一步结果自动锁定为下一步的默认参考图
 */
export function resolveStepStates(
  steps: WorkflowStepSpec[],
  states: Record<string, StepState>,
): StepState[] {
  const done = new Set(
    Object.values(states).filter((s) => s.status === "confirmed").map((s) => s.stepId),
  )

  return steps.map((step) => {
    const prev = states[step.stepId]
    if (prev && (prev.status === "running" || prev.status === "awaiting_confirm" || prev.status === "confirmed")) {
      return prev
    }
    const locked = (step.dependsOn ?? []).some((d) => !done.has(d))
    return {
      stepId: step.stepId,
      status: (locked ? "locked" : "ready") as StepStatus,
      chosenAssetUrl: prev?.chosenAssetUrl ?? null,
    }
  })
}

/** 当前应该展示的步骤（第一个未 confirmed 的） */
export function currentStep<T extends StepState>(states: T[]): T | null {
  return states.find((s) => s.status !== "confirmed") ?? null
}

export function assertStepReady(states: StepState[], stepId: string): void {
  const s = states.find((x) => x.stepId === stepId)
  if (!s || s.status === "locked") {
    throw new Error("STEP_LOCKED") // 由 route 层转成 409
  }
  if (s.status === "running") {
    throw new Error("DUPLICATE_SUBMIT") // 409
  }
}

/** 全部步骤确认后才允许「完成工作流」 */
export function isWorkflowComplete(states: StepState[]): boolean {
  return states.length > 0 && states.every((s) => s.status === "confirmed")
}

// ---------- 运行态工作流引擎（T09，零运行时依赖）----------

export interface WorkflowStepDAGNode {
  id: string
  dependsOn: readonly string[]
  inputSlots?: readonly WorkflowInputSlot[]
}

function emptyRuntimeState(stepId: string, status: StepStatus): StepRuntimeState {
  return {
    stepId,
    status,
    chosenAssetId: null,
    chosenAssetUrl: null,
    activeTaskId: null,
    lastTaskId: null,
    lastTaskStatus: null,
    lastErrorCode: null,
    candidateAssets: [],
    confirmedAt: null,
  }
}

/** 从 workflow_runs.step_states JSONB 安全反序列化运行态映射 */
export function parseStoredRuntimeStates(raw: unknown): Record<string, StepRuntimeState> {
  if (!Array.isArray(raw)) return {}
  const map: Record<string, StepRuntimeState> = {}
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue
    const obj = item as Record<string, unknown>
    if (typeof obj.stepId !== "string" || !obj.stepId) continue
    const status = obj.status
    const validStatus: StepStatus =
      status === "locked" ||
      status === "ready" ||
      status === "running" ||
      status === "awaiting_confirm" ||
      status === "confirmed"
        ? status
        : "locked"

    const candidates: StepCandidateAsset[] = Array.isArray(obj.candidateAssets)
      ? obj.candidateAssets
          .filter(
            (c): c is Record<string, unknown> =>
              typeof c === "object" &&
              c !== null &&
              typeof (c as Record<string, unknown>).id === "string" &&
              typeof (c as Record<string, unknown>).url === "string" &&
              typeof (c as Record<string, unknown>).taskId === "string",
          )
          .map((c) => ({
            id: c.id as string,
            url: c.url as string,
            taskId: c.taskId as string,
          }))
      : []

    map[obj.stepId] = {
      stepId: obj.stepId,
      status: validStatus,
      chosenAssetId: typeof obj.chosenAssetId === "string" ? obj.chosenAssetId : null,
      chosenAssetUrl: typeof obj.chosenAssetUrl === "string" ? obj.chosenAssetUrl : null,
      activeTaskId: typeof obj.activeTaskId === "string" ? obj.activeTaskId : null,
      lastTaskId: typeof obj.lastTaskId === "string" ? obj.lastTaskId : null,
      lastTaskStatus: typeof obj.lastTaskStatus === "string" ? (obj.lastTaskStatus as TaskStatus) : null,
      lastErrorCode: typeof obj.lastErrorCode === "string" ? obj.lastErrorCode : null,
      candidateAssets: candidates,
      confirmedAt: typeof obj.confirmedAt === "string" ? obj.confirmedAt : null,
    }
  }
  return map
}

/** 结合步骤 DAG 依赖与持久化状态，计算完整运行态数组 */
export function resolveRuntimeStepStates(
  steps: readonly WorkflowStepDAGNode[],
  stored: Record<string, StepRuntimeState>,
): StepRuntimeState[] {
  const confirmed = new Set(
    Object.values(stored)
      .filter((s) => s.status === "confirmed")
      .map((s) => s.stepId),
  )

  return steps.map((step) => {
    const prev = stored[step.id]
    const locked = step.dependsOn.some((dep) => !confirmed.has(dep))

    if (prev && (prev.status === "running" || prev.status === "awaiting_confirm" || prev.status === "confirmed")) {
      return {
        ...prev,
        candidateAssets: [...prev.candidateAssets],
      }
    }

    const base = prev ?? emptyRuntimeState(step.id, locked ? "locked" : "ready")
    return {
      ...base,
      status: locked ? "locked" : "ready",
      candidateAssets: [...base.candidateAssets],
    }
  })
}

/** 自动解析某步骤已锁定的前置步骤确认图（defaultOutputStepId 优先，其次 dependsOn） */
export function resolveLockedStepReferences(
  step: WorkflowStepDAGNode,
  states: readonly StepRuntimeState[],
): LockedStepReference[] {
  const byId = new Map(states.map((s) => [s.stepId, s]))
  const lockedRefs: LockedStepReference[] = []
  const seenStepIds = new Set<string>()

  for (const slot of step.inputSlots ?? []) {
    const sourceId = slot.defaultOutputStepId
    if (!sourceId) continue
    const sourceState = byId.get(sourceId)
    if (sourceState?.status === "confirmed" && sourceState.chosenAssetUrl) {
      lockedRefs.push({
        sourceStepId: sourceId,
        url: sourceState.chosenAssetUrl,
        assetId: sourceState.chosenAssetId,
        slotId: slot.id,
      })
      seenStepIds.add(sourceId)
    }
  }

  for (const depId of step.dependsOn) {
    if (seenStepIds.has(depId)) continue
    const depState = byId.get(depId)
    if (depState?.status === "confirmed" && depState.chosenAssetUrl) {
      lockedRefs.push({
        sourceStepId: depId,
        url: depState.chosenAssetUrl,
        assetId: depState.chosenAssetId,
      })
      seenStepIds.add(depId)
    }
  }

  return lockedRefs
}

/** 为整条工作流全部步骤计算锁定参考图映射 */
export function resolveAllLockedReferences(
  steps: readonly WorkflowStepDAGNode[],
  states: readonly StepRuntimeState[],
): Record<string, LockedStepReference[]> {
  const out: Record<string, LockedStepReference[]> = {}
  for (const step of steps) {
    out[step.id] = resolveLockedStepReferences(step, states)
  }
  return out
}

function toRecord(states: readonly StepRuntimeState[]): Record<string, StepRuntimeState> {
  const map: Record<string, StepRuntimeState> = {}
  for (const s of states) map[s.stepId] = s
  return map
}

/** 提交本步骤：校验 DAG 解锁与非并发运行，推进为 running（失败抛 STEP_LOCKED / DUPLICATE_SUBMIT / NOT_FOUND） */
export function transitionStepToRunning(
  steps: readonly WorkflowStepDAGNode[],
  stored: Record<string, StepRuntimeState>,
  stepId: string,
  taskId: string,
): StepRuntimeState[] {
  const current = resolveRuntimeStepStates(steps, stored)
  const target = current.find((s) => s.stepId === stepId)
  if (!target) {
    throw new Error("NOT_FOUND")
  }
  if (target.status === "locked") {
    throw new Error("STEP_LOCKED")
  }
  if (target.status === "running") {
    throw new Error("DUPLICATE_SUBMIT")
  }

  const nextMap = toRecord(current)
  nextMap[stepId] = {
    ...target,
    status: "running",
    activeTaskId: taskId,
    lastTaskId: taskId,
    lastTaskStatus: "queued",
    lastErrorCode: null,
  }
  return resolveRuntimeStepStates(steps, nextMap)
}

/** Worker 成功出图：写入候选资产并推进到 awaiting_confirm（等待用户选图确认） */
export function transitionStepToAwaitingConfirm(
  steps: readonly WorkflowStepDAGNode[],
  stored: Record<string, StepRuntimeState>,
  stepId: string,
  taskId: string,
  generatedAssets: readonly StepCandidateAsset[],
): StepRuntimeState[] {
  const current = resolveRuntimeStepStates(steps, stored)
  const target = current.find((s) => s.stepId === stepId)
  if (!target) return current

  const merged = [...generatedAssets]
  const seen = new Set(generatedAssets.map((a) => a.id))
  for (const prev of target.candidateAssets) {
    if (!seen.has(prev.id)) {
      seen.add(prev.id)
      merged.push(prev)
    }
  }

  const nextMap = toRecord(current)
  nextMap[stepId] = {
    ...target,
    status: "awaiting_confirm",
    activeTaskId: null,
    lastTaskId: taskId,
    lastTaskStatus: "finished",
    lastErrorCode: null,
    candidateAssets: merged,
  }
  return resolveRuntimeStepStates(steps, nextMap)
}

/** Worker 失败或超时解卡（W05）：释放 running 锁回退至 ready，允许立即重试 */
export function transitionStepToFailed(
  steps: readonly WorkflowStepDAGNode[],
  stored: Record<string, StepRuntimeState>,
  stepId: string,
  taskId: string,
  terminalStatus: "failed" | "timeout",
  errorCode: string,
): StepRuntimeState[] {
  const current = resolveRuntimeStepStates(steps, stored)
  const target = current.find((s) => s.stepId === stepId)
  if (!target) return current

  const nextMap = toRecord(current)
  nextMap[stepId] = {
    ...target,
    status: "ready",
    activeTaskId: null,
    lastTaskId: taskId,
    lastTaskStatus: terminalStatus,
    lastErrorCode: errorCode,
  }
  return resolveRuntimeStepStates(steps, nextMap)
}

export type ConfirmStepResultOutcome =
  | { ok: true; states: StepRuntimeState[] }
  | { ok: false; code: "NOT_FOUND" | "STEP_LOCKED" | "DUPLICATE_SUBMIT" | "NO_CANDIDATE" | "ASSET_MISMATCH" }

/** 用户选定本步结果：推进为 confirmed，自动解锁所有满足 dependsOn 的后续步骤 */
export function confirmStepResult(
  steps: readonly WorkflowStepDAGNode[],
  stored: Record<string, StepRuntimeState>,
  stepId: string,
  choice: { assetId?: string | null; assetUrl?: string | null },
  now: Date = new Date(),
): ConfirmStepResultOutcome {
  const current = resolveRuntimeStepStates(steps, stored)
  const target = current.find((s) => s.stepId === stepId)
  if (!target) return { ok: false, code: "NOT_FOUND" }
  if (target.status === "locked") return { ok: false, code: "STEP_LOCKED" }
  if (target.status === "running") return { ok: false, code: "DUPLICATE_SUBMIT" }
  if (target.candidateAssets.length === 0) return { ok: false, code: "NO_CANDIDATE" }

  let matched: StepCandidateAsset | undefined
  if (choice.assetId) {
    matched = target.candidateAssets.find((a) => a.id === choice.assetId)
  } else if (choice.assetUrl) {
    matched = target.candidateAssets.find((a) => a.url === choice.assetUrl)
  } else {
    matched = target.candidateAssets[0]
  }

  if (!matched) return { ok: false, code: "ASSET_MISMATCH" }

  const nextMap = toRecord(current)
  nextMap[stepId] = {
    ...target,
    status: "confirmed",
    chosenAssetId: matched.id,
    chosenAssetUrl: matched.url,
    activeTaskId: null,
    confirmedAt: now.toISOString(),
  }
  return { ok: true, states: resolveRuntimeStepStates(steps, nextMap) }
}

export type ManualOverrideOutcome =
  | { ok: true; states: StepRuntimeState[] }
  | { ok: false; code: "NOT_FOUND" | "STEP_LOCKED" | "DUPLICATE_SUBMIT" }

/**
 * 手工步骤（kind:manual）或手动上传覆盖结果（T10）：
 *   - 校验步骤已解锁且未处于 running（locked → 409 STEP_LOCKED，running → 409 DUPLICATE_SUBMIT）
 *   - 直接置本步为 confirmed 并写入 chosenAssetId/chosenAssetUrl，自动解锁所有下游 dependsOn 步骤
 */
export function applyManualStepOverride(
  steps: readonly WorkflowStepDAGNode[],
  stored: Record<string, StepRuntimeState>,
  stepId: string,
  override: { assetId: string; assetUrl: string },
  now: Date = new Date(),
): ManualOverrideOutcome {
  const current = resolveRuntimeStepStates(steps, stored)
  const target = current.find((s) => s.stepId === stepId)
  if (!target) return { ok: false, code: "NOT_FOUND" }
  if (target.status === "locked") return { ok: false, code: "STEP_LOCKED" }
  if (target.status === "running") return { ok: false, code: "DUPLICATE_SUBMIT" }

  const existsInCandidates = target.candidateAssets.some((c) => c.id === override.assetId)
  const nextCandidates: StepCandidateAsset[] = existsInCandidates
    ? [...target.candidateAssets]
    : [{ id: override.assetId, url: override.assetUrl, taskId: "manual" }, ...target.candidateAssets]

  const nextMap = toRecord(current)
  nextMap[stepId] = {
    ...target,
    status: "confirmed",
    chosenAssetId: override.assetId,
    chosenAssetUrl: override.assetUrl,
    activeTaskId: null,
    lastErrorCode: null,
    candidateAssets: nextCandidates,
    confirmedAt: now.toISOString(),
  }
  return { ok: true, states: resolveRuntimeStepStates(steps, nextMap) }
}
