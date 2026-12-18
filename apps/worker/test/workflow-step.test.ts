import { describe, expect, it } from "vitest"
import type { StepRuntimeState } from "@moto/shared"
import type { WorkflowStepExecutionSpec } from "@moto/db"
import { processWorkflowStepJob, type WorkflowStepJobStore } from "../src/jobs/workflow-step"
import type { GenRequest, WorkflowStepJobPayload } from "../src/providers"

const MOCK_SPEC: WorkflowStepExecutionSpec = {
  workflowId: "social-showcase-case",
  workflowTitle: "社交展示面",
  routeMaxRef: 6,
  step: {
    id: "step-2",
    seq: 2,
    sequenceLabel: "STEP 2",
    title: "场景穿搭融合",
    stepKind: "generate",
    modelId: "gemini-nano-banana-2",
    modelRouteId: "beauty-main",
    aspectRatio: "16:9",
    imageSize: "2K",
    generateCount: 2,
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
    ],
    hiddenReferenceUrls: ["https://internal.moto.local/hidden-ref-1.webp"],
    serverPrompt: "【SERVER_PROMPT】严禁更改骨相与原生肤质",
    instruction: "【主指令】融合图一人物与图二穿搭",
    sceneCandidates: ["【场景】高定棚拍柔和自然光"],
    poseCandidates: ["【姿态】自然站姿微侧目视镜头"],
  },
  allSteps: [
    { id: "step-1", dependsOn: [], inputSlots: [] },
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
      ],
    },
  ],
}

const STORED_STATES_STEP1_CONFIRMED: StepRuntimeState[] = [
  {
    stepId: "step-1",
    status: "confirmed",
    chosenAssetId: "asset-s1",
    chosenAssetUrl: "https://cdn.moto.local/step1-confirmed.webp",
    activeTaskId: null,
    lastTaskId: "task-s1",
    lastTaskStatus: "finished",
    lastErrorCode: null,
    candidateAssets: [{ id: "asset-s1", url: "https://cdn.moto.local/step1-confirmed.webp", taskId: "task-s1" }],
    confirmedAt: "2026-11-24T00:00:00.000Z",
  },
  {
    stepId: "step-2",
    status: "running",
    chosenAssetId: null,
    chosenAssetUrl: null,
    activeTaskId: "task-s2",
    lastTaskId: "task-s2",
    lastTaskStatus: "queued",
    lastErrorCode: null,
    candidateAssets: [],
    confirmedAt: null,
  },
]

const BASE_PAYLOAD: WorkflowStepJobPayload = {
  kind: "workflow-step",
  taskId: "task-s2",
  tenantId: "00000000-0000-0000-0000-000000000001",
  userId: "00000000-0000-0000-0000-000000000002",
  workflowId: "social-showcase-case",
  stepId: "step-2",
  workflowRunId: "00000000-0000-0000-0000-000000000099",
  userPrompt: "【用户补充】发丝更蓬松自然",
  userRefUrls: ["https://user.moto.local/outfit.webp"],
}

describe("processWorkflowStepJob (W03 / W04 / W05)", () => {
  it("W03 + W04: injects serverPrompt + 3-part prompt and places hiddenReferenceUrls before locked & user refs", async () => {
    const progressLog: string[] = []
    let capturedReq: GenRequest | null = null
    let nextStatesSaved: StepRuntimeState[] = []

    const store: WorkflowStepJobStore = {
      loadStepSpec: async () => MOCK_SPEC,
      loadRunStepStates: async () => STORED_STATES_STEP1_CONFIRMED,
      markProgress: async (_t, _id, status) => {
        progressLog.push(status)
        return true
      },
      completeStepWithSettlement: async (_t, _id, _runId, _input, computeNext) => {
        nextStatesSaved = computeNext(STORED_STATES_STEP1_CONFIRMED, [
          { id: "asset-s2-1", url: "https://cdn.moto.local/s2-1.webp", taskId: "task-s2" },
        ]) as StepRuntimeState[]
        return { alreadyTerminal: false, assetIds: ["asset-s2-1"] }
      },
      failStepWithRefund: async () => ({ alreadyTerminal: false, refunded: false }),
    }

    const outcome = await processWorkflowStepJob(BASE_PAYLOAD, {
      store,
      router: {
        run: async (req) => {
          capturedReq = req
          return {
            urls: ["https://cdn.moto.local/s2-1.webp"],
            provider: "relay",
            model: "gemini-nano-banana-2",
            costCny: 0.4,
            latencyMs: 120,
            providerTaskId: "prov-1",
            raw: {},
          }
        },
      },
    })

    // 严格推进 7 态
    expect(progressLog).toEqual(["preparing", "submitting", "running", "saving", "downloadingResult"])
    expect(outcome.assetIds).toEqual(["asset-s2-1"])

    // W03 + 铁律 ①：上游收到的提示词顺序严格为 serverPrompt → 主指令 → 场景 → 姿态 → 用户补充
    expect(capturedReq).not.toBeNull()
    expect(capturedReq!.prompt.split("\n\n")).toEqual([
      "【SERVER_PROMPT】严禁更改骨相与原生肤质",
      "【主指令】融合图一人物与图二穿搭",
      "【场景】高定棚拍柔和自然光",
      "【姿态】自然站姿微侧目视镜头",
      "【用户补充】发丝更蓬松自然",
    ])

    // W04：上游参考图严格为 hiddenReferenceUrls → STEP1 锁定确认图 → 用户上传图
    expect(capturedReq!.refImages).toEqual([
      "https://internal.moto.local/hidden-ref-1.webp",
      "https://cdn.moto.local/step1-confirmed.webp",
      "https://user.moto.local/outfit.webp",
    ])

    // 步骤状态推进至 awaiting_confirm 等待用户选图确认
    const s2 = nextStatesSaved.find((s) => s.stepId === "step-2")
    expect(s2?.status).toBe("awaiting_confirm")
    expect(s2?.activeTaskId).toBeNull()
    expect(s2?.candidateAssets).toHaveLength(1)
  })

  it("W05: marks timeout, refunds points, and unlocks step back to ready on hang", async () => {
    let failedTerminal = ""
    let failedCode = ""
    let recoveredStates: StepRuntimeState[] = []

    const store: WorkflowStepJobStore = {
      loadStepSpec: async () => MOCK_SPEC,
      loadRunStepStates: async () => STORED_STATES_STEP1_CONFIRMED,
      markProgress: async () => true,
      completeStepWithSettlement: async () => ({ alreadyTerminal: false, assetIds: [] }),
      failStepWithRefund: async (_t, _id, _runId, input, computeNext) => {
        failedTerminal = input.terminalStatus
        failedCode = input.errorCode
        recoveredStates = computeNext(STORED_STATES_STEP1_CONFIRMED) as StepRuntimeState[]
        return { alreadyTerminal: false, refunded: true }
      },
    }

    await expect(
      processWorkflowStepJob(
        BASE_PAYLOAD,
        {
          store,
          timeoutMs: 25,
          router: {
            run: () => new Promise(() => {}), // 模拟上游卡死
          },
        },
        { attemptsMade: 0, maxAttempts: 1 },
      ),
    ).rejects.toThrow("TIMEOUT")

    expect(failedTerminal).toBe("timeout")
    expect(failedCode).toBe("TIMEOUT")
    const s2 = recoveredStates.find((s) => s.stepId === "step-2")
    expect(s2?.status).toBe("ready")
    expect(s2?.activeTaskId).toBeNull()
    expect(s2?.lastTaskStatus).toBe("timeout")
  })
})
