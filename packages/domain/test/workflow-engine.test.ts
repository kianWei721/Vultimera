import { describe, expect, it } from "vitest"
import { AppError } from "@moto/shared"
import { assembleStepReferences, assembleWorkflowPrompt } from "../src/prompt-compose"
import {
  confirmStepResult,
  currentStep,
  isWorkflowComplete,
  resolveLockedStepReferences,
  resolveRuntimeStepStates,
  transitionStepToAwaitingConfirm,
  transitionStepToFailed,
  transitionStepToRunning,
  type WorkflowStepDAGNode,
} from "../src/workflow-engine"
import { validateWorkflowPins } from "../src/workflow-run"

const CHAIN_STEPS: WorkflowStepDAGNode[] = [
  {
    id: "step-1",
    dependsOn: [],
    inputSlots: [
      {
        id: "slot-1",
        label: "人像参考图",
        required: true,
        sourceMode: "both",
        allowUserUpload: true,
        allowAssetLibrarySelection: true,
        defaultOutputStepId: null,
      },
    ],
  },
  {
    id: "step-2",
    dependsOn: ["step-1"],
    inputSlots: [
      {
        id: "slot-1",
        label: "STEP1人像三视图",
        required: true,
        sourceMode: "both",
        allowUserUpload: true,
        allowAssetLibrarySelection: true,
        defaultOutputStepId: "step-1",
      },
      {
        id: "slot-2",
        label: "时尚穿搭图",
        required: true,
        sourceMode: "both",
        allowUserUpload: true,
        allowAssetLibrarySelection: true,
        defaultOutputStepId: null,
      },
    ],
  },
  {
    id: "step-3",
    dependsOn: ["step-1", "step-2"],
    inputSlots: [],
  },
]

describe("workflow-engine DAG & locking (W01/W02/W05)", () => {
  it("W01: locks downstream steps until all dependsOn are confirmed", () => {
    const initial = resolveRuntimeStepStates(CHAIN_STEPS, {})
    expect(initial.map((s) => [s.stepId, s.status])).toEqual([
      ["step-1", "ready"],
      ["step-2", "locked"],
      ["step-3", "locked"],
    ])
    expect(currentStep(initial)?.stepId).toBe("step-1")

    // 直接触发 STEP2 必须抛 STEP_LOCKED（409）
    expect(() => transitionStepToRunning(CHAIN_STEPS, {}, "step-2", "task-bad")).toThrow(
      "STEP_LOCKED",
    )
  })

  it("W02: rejects concurrent submission on a running step with DUPLICATE_SUBMIT (409)", () => {
    const running = transitionStepToRunning(CHAIN_STEPS, {}, "step-1", "task-1")
    const map = Object.fromEntries(running.map((s) => [s.stepId, s]))

    expect(map["step-1"]?.status).toBe("running")
    expect(() => transitionStepToRunning(CHAIN_STEPS, map, "step-1", "task-2")).toThrow(
      "DUPLICATE_SUBMIT",
    )
  })

  it("auto-unlocks STEP2 after STEP1 confirm and locks STEP1 result as STEP2 reference", () => {
    const s1Run = transitionStepToRunning(CHAIN_STEPS, {}, "step-1", "task-1")
    const s1Wait = transitionStepToAwaitingConfirm(
      CHAIN_STEPS,
      Object.fromEntries(s1Run.map((s) => [s.stepId, s])),
      "step-1",
      "task-1",
      [
        { id: "asset-1a", url: "https://cdn.example.com/1a.webp", taskId: "task-1" },
        { id: "asset-1b", url: "https://cdn.example.com/1b.webp", taskId: "task-1" },
      ],
    )
    const s1WaitMap = Object.fromEntries(s1Wait.map((s) => [s.stepId, s]))
    // 尚未确认时 STEP2 依然锁定
    expect(s1WaitMap["step-1"]?.status).toBe("awaiting_confirm")
    expect(s1WaitMap["step-2"]?.status).toBe("locked")

    const confirmRes = confirmStepResult(CHAIN_STEPS, s1WaitMap, "step-1", {
      assetId: "asset-1b",
    })
    expect(confirmRes.ok).toBe(true)
    if (!confirmRes.ok) return
    const afterConfirm = confirmRes.states
    const afterMap = Object.fromEntries(afterConfirm.map((s) => [s.stepId, s]))
    expect(afterMap["step-1"]?.status).toBe("confirmed")
    expect(afterMap["step-1"]?.chosenAssetUrl).toBe("https://cdn.example.com/1b.webp")
    expect(afterMap["step-2"]?.status).toBe("ready")
    expect(afterMap["step-3"]?.status).toBe("locked")
    expect(isWorkflowComplete(afterConfirm)).toBe(false)

    // 自动锁定 STEP1 确认图作为 STEP2 参考图
    const lockedRefs = resolveLockedStepReferences(CHAIN_STEPS[1]!, afterConfirm)
    expect(lockedRefs).toEqual([
      {
        sourceStepId: "step-1",
        url: "https://cdn.example.com/1b.webp",
        assetId: "asset-1b",
        slotId: "slot-1",
      },
    ])
  })

  it("W05: unlocks step back to ready on timeout/failure with error trace", () => {
    const running = transitionStepToRunning(CHAIN_STEPS, {}, "step-1", "task-timeout")
    const map = Object.fromEntries(running.map((s) => [s.stepId, s]))
    const recovered = transitionStepToFailed(
      CHAIN_STEPS,
      map,
      "step-1",
      "task-timeout",
      "timeout",
      "TIMEOUT",
    )
    const st = recovered.find((s) => s.stepId === "step-1")
    expect(st?.status).toBe("ready")
    expect(st?.activeTaskId).toBeNull()
    expect(st?.lastTaskStatus).toBe("timeout")
    expect(st?.lastErrorCode).toBe("TIMEOUT")
  })
})

describe("workflow server prompt & reference assembly (W03/W04)", () => {
  it("W03: preserves exact order serverPrompt → instruction → scene → pose → userPrompt", () => {
    const assembled = assembleWorkflowPrompt({
      systemPrompt: "【服务端系统指令】保持原生骨相",
      instruction: "【主指令】将图二鼻型融合到图一",
      sceneCandidates: ["【场景】面诊室柔和平光"],
      poseCandidates: ["【姿态】自然正脸微侧"],
      userPrompt: "【用户补充】冷白皮细节",
      seed: "task-seed-1",
    })

    const segments = assembled.split("\n\n")
    expect(segments).toEqual([
      "【服务端系统指令】保持原生骨相",
      "【主指令】将图二鼻型融合到图一",
      "【场景】面诊室柔和平光",
      "【姿态】自然正脸微侧",
      "【用户补充】冷白皮细节",
    ])
  })

  it("W04: puts hiddenReferenceUrls before locked prior step outputs and user references", () => {
    const refs = assembleStepReferences({
      hiddenReferenceUrls: ["https://internal/h1.webp", "https://internal/h2.webp"],
      lockedStepReferenceUrls: ["https://cdn/step1-out.webp"],
      userReferenceUrls: [
        "https://internal/h1.webp", // 重复图不应把内置图挤到后面
        "https://user/u1.webp",
        "https://user/u2.webp",
      ],
      maxRef: 4,
    })

    expect(refs).toEqual([
      "https://internal/h1.webp",
      "https://internal/h2.webp",
      "https://cdn/step1-out.webp",
      "https://user/u1.webp",
    ])
  })

  it("rejects >6 pinned workflows with 422 PIN_LIMIT_EXCEEDED instead of silent truncation", () => {
    const published = new Set(["w1", "w2", "w3", "w4", "w5", "w6", "w7"])
    expect(validateWorkflowPins({ workflowIds: ["w1", "w2", "w1"] }, published)).toEqual([
      "w1",
      "w2",
    ])
    expect(() =>
      validateWorkflowPins({ workflowIds: ["w1", "w2", "w3", "w4", "w5", "w6", "w7"] }, published),
    ).toThrow(new AppError("PIN_LIMIT_EXCEEDED"))
  })
})
