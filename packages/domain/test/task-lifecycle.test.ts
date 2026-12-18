import { describe, expect, it } from "vitest"
import {
  classifyTaskFailure,
  computeTaskTimeoutMs,
  isTerminalTaskStatus,
  isValidTaskTransition,
} from "../src/task-lifecycle"

describe("task-lifecycle 状态机", () => {
  it("严格按 7 态顺序推进，不允许跳态或终态回退", () => {
    const chain = [
      "queued",
      "preparing",
      "submitting",
      "running",
      "saving",
      "downloadingResult",
      "finished",
    ] as const
    for (let i = 0; i < chain.length - 1; i++) {
      expect(isValidTaskTransition(chain[i]!, chain[i + 1]!)).toBe(true)
    }
    expect(isValidTaskTransition("queued", "finished")).toBe(false)
    expect(isValidTaskTransition("running", "failed")).toBe(true)
    expect(isValidTaskTransition("running", "timeout")).toBe(true)
    expect(isValidTaskTransition("finished", "failed")).toBe(false)
    expect(isValidTaskTransition("failed", "queued")).toBe(false)
    expect(isTerminalTaskStatus("finished")).toBe(true)
    expect(isTerminalTaskStatus("failed")).toBe(true)
    expect(isTerminalTaskStatus("timeout")).toBe(true)
    expect(isTerminalTaskStatus("running")).toBe(false)
  })

  it("超时阈值 = max(360s, avg * 3)", () => {
    expect(computeTaskTimeoutMs(90)).toBe(360_000)
    expect(computeTaskTimeoutMs(200)).toBe(600_000)
    expect(computeTaskTimeoutMs(-1)).toBe(360_000)
  })

  it("失败归类：区分 timeout / NO_ROUTE / 上游 HTTP 状态码", () => {
    expect(classifyTaskFailure({ code: "TIMEOUT", retryable: true })).toEqual({
      terminalStatus: "timeout",
      errorCode: "TIMEOUT",
      retryable: true,
    })
    expect(classifyTaskFailure({ code: "NO_ROUTE", retryable: false })).toEqual({
      terminalStatus: "failed",
      errorCode: "NO_ROUTE",
      retryable: false,
    })
    expect(classifyTaskFailure({ code: "502", retryable: true })).toEqual({
      terminalStatus: "failed",
      errorCode: "UPSTREAM_502",
      retryable: true,
    })
    expect(classifyTaskFailure(new Error("boom"))).toEqual({
      terminalStatus: "failed",
      errorCode: "WORKER_ERROR",
      retryable: false,
    })
  })
})
