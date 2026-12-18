import { describe, expect, it } from "vitest"
import { AppError, MAX_UPLOAD_BYTES, UPLOAD_MESSAGE } from "@moto/shared"
import {
  applyManualStepOverride,
  resolveLockedStepReferences,
  resolveRuntimeStepStates,
  transitionStepToRunning,
  type WorkflowStepDAGNode,
} from "../src/workflow-engine"
import { parseManualReferenceInput, validateUploadedImage } from "../src/workflow-run"

const MANUAL_DAG: WorkflowStepDAGNode[] = [
  {
    id: "manual-step-1",
    dependsOn: [],
    inputSlots: [],
  },
  {
    id: "gen-step-2",
    dependsOn: ["manual-step-1"],
    inputSlots: [
      {
        id: "slot-1",
        label: "STEP1手动拼图",
        required: true,
        sourceMode: "both",
        allowUserUpload: true,
        allowAssetLibrarySelection: true,
        defaultOutputStepId: "manual-step-1",
      },
    ],
  },
]

describe("manual step & override (T10)", () => {
  it("transitions ready manual step to confirmed and unlocks downstream step from locked to ready", () => {
    const initial = resolveRuntimeStepStates(MANUAL_DAG, {})
    expect(initial.map((s) => [s.stepId, s.status])).toEqual([
      ["manual-step-1", "ready"],
      ["gen-step-2", "locked"],
    ])

    const res = applyManualStepOverride(MANUAL_DAG, {}, "manual-step-1", {
      assetId: "asset-m1",
      assetUrl: "/api/uploads/00000000-0000-0000-0000-000000000001",
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return

    expect(res.states.map((s) => [s.stepId, s.status])).toEqual([
      ["manual-step-1", "confirmed"],
      ["gen-step-2", "ready"],
    ])
    expect(res.states[0]?.chosenAssetUrl).toBe("/api/uploads/00000000-0000-0000-0000-000000000001")

    // 下一步自动锁定手工步骤上传的结果作为参考图
    const locked = resolveLockedStepReferences(MANUAL_DAG[1]!, res.states)
    expect(locked).toEqual([
      {
        sourceStepId: "manual-step-1",
        url: "/api/uploads/00000000-0000-0000-0000-000000000001",
        assetId: "asset-m1",
        slotId: "slot-1",
      },
    ])
  })

  it("blocks manual override on locked or running steps", () => {
    const lockedRes = applyManualStepOverride(MANUAL_DAG, {}, "gen-step-2", {
      assetId: "a",
      assetUrl: "https://cdn.example.com/a.webp",
    })
    expect(lockedRes).toEqual({ ok: false, code: "STEP_LOCKED" })

    const running = transitionStepToRunning(MANUAL_DAG, {}, "manual-step-1", "task-1")
    const runningMap = Object.fromEntries(running.map((s) => [s.stepId, s]))
    const runningRes = applyManualStepOverride(MANUAL_DAG, runningMap, "manual-step-1", {
      assetId: "a",
      assetUrl: "https://cdn.example.com/a.webp",
    })
    expect(runningRes).toEqual({ ok: false, code: "DUPLICATE_SUBMIT" })
  })

  it("validates manual-reference payload (requires runId and url or assetId)", () => {
    expect(() =>
      parseManualReferenceInput({ workflowRunId: "00000000-0000-0000-0000-000000000001" }),
    ).toThrow(new AppError("INVALID_PARAM", UPLOAD_MESSAGE.sourceRequired))

    const ok = parseManualReferenceInput({
      workflowRunId: "00000000-0000-0000-0000-000000000001",
      slotId: "slot-1",
      url: "/api/uploads/00000000-0000-0000-0000-000000000002",
    })
    expect(ok.slotId).toBe("slot-1")
    expect(ok.url).toBe("/api/uploads/00000000-0000-0000-0000-000000000002")
  })

  it("validates uploaded image magic bytes and 15MB size limit", () => {
    const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(validateUploadedImage({ mimeType: "image/png", sizeBytes: 1024, headerBytes: pngHeader }))
      .toEqual({ mimeType: "image/png", ext: "png" })

    // 超 15MB 报原文案
    expect(() =>
      validateUploadedImage({
        mimeType: "image/png",
        sizeBytes: MAX_UPLOAD_BYTES + 1,
        headerBytes: pngHeader,
      }),
    ).toThrow(new AppError("INVALID_PARAM", UPLOAD_MESSAGE.fileTooLarge))

    // 伪造 PNG（实为文本）拒绝
    const fakeHeader = new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e, 0x00, 0x00])
    expect(() =>
      validateUploadedImage({ mimeType: "image/png", sizeBytes: 100, headerBytes: fakeHeader }),
    ).toThrow(new AppError("INVALID_PARAM", UPLOAD_MESSAGE.invalidImageType))
  })
})
