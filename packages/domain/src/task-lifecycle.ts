/**
 * 生成任务 7 态状态机与超时/失败归类（纯函数，T06）。
 *
 * 状态流转（铁律 ⑤）：
 *   queued → preparing → submitting → running → saving → downloadingResult → finished
 *   任意非终态均可转入终态：failed / timeout（并触发积分退款）
 */
import { TASK_MIN_TIMEOUT_MS, TASK_TERMINAL, type TaskStatus } from "@moto/shared"

const ALLOWED_NEXT: Record<TaskStatus, readonly TaskStatus[]> = {
  queued: ["preparing", "failed", "timeout"],
  preparing: ["submitting", "failed", "timeout"],
  submitting: ["running", "failed", "timeout"],
  running: ["saving", "failed", "timeout"],
  saving: ["downloadingResult", "failed", "timeout"],
  downloadingResult: ["finished", "failed", "timeout"],
  finished: [],
  failed: [],
  timeout: [],
}

export function isTerminalTaskStatus(status: string): status is (typeof TASK_TERMINAL)[number] {
  return (TASK_TERMINAL as readonly string[]).includes(status)
}

export function isValidTaskTransition(from: TaskStatus, to: TaskStatus): boolean {
  return ALLOWED_NEXT[from].includes(to)
}

/**
 * 卡死超时阈值（PRD §6.2 #6）：max(360s, 模型平均耗时 × 3)。
 */
export function computeTaskTimeoutMs(avgModelSeconds = 90): number {
  const safeAvg = Number.isFinite(avgModelSeconds) && avgModelSeconds > 0 ? avgModelSeconds : 90
  return Math.max(TASK_MIN_TIMEOUT_MS, Math.round(safeAvg * 3 * 1000))
}

export interface ClassifiedTaskFailure {
  terminalStatus: "failed" | "timeout"
  errorCode: string
  retryable: boolean
}

/** 将 provider/队列异常归一为落库终态与稳定 error_code */
export function classifyTaskFailure(err: unknown): ClassifiedTaskFailure {
  if (err && typeof err === "object") {
    const rec = err as { name?: unknown; code?: unknown; retryable?: unknown; message?: unknown }
    const code = typeof rec.code === "string" ? rec.code : ""
    const name = typeof rec.name === "string" ? rec.name : ""
    const retryable = rec.retryable === true

    if (name === "AbortError" || code === "TIMEOUT" || code === "408" || code === "504") {
      return { terminalStatus: "timeout", errorCode: code === "504" ? "UPSTREAM_504" : "TIMEOUT", retryable: true }
    }
    if (code === "NO_ROUTE") {
      return { terminalStatus: "failed", errorCode: "NO_ROUTE", retryable: false }
    }
    if (code === "INVALID_JOB") {
      return { terminalStatus: "failed", errorCode: "INVALID_JOB", retryable: false }
    }
    if (/^\d{3}$/.test(code)) {
      return { terminalStatus: "failed", errorCode: `UPSTREAM_${code}`, retryable }
    }
    if (code) {
      return { terminalStatus: "failed", errorCode: code.toUpperCase().slice(0, 40), retryable }
    }
  }
  return { terminalStatus: "failed", errorCode: "WORKER_ERROR", retryable: false }
}
