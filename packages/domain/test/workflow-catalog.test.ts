import { describe, expect, it } from "vitest"
import { AppError, WORKFLOW_MESSAGE } from "@moto/shared"
import {
  buildAutomationWorkflowsPayload,
  parseAdminWorkflowCreateInput,
  parseAdminWorkflowUpdateInput,
  toPublicWorkflowDTO,
  type PublicWorkflowSource,
} from "../src/workflow-catalog"

describe("workflow-catalog public sanitization (铁律 ②)", () => {
  it("physically strips secret prompt fields and hidden reference urls from public DTO", () => {
    const poisoned = {
      id: "nose-demo",
      title: "鼻部示范",
      subtitle: "鼻",
      summary: null,
      coverImage: null,
      demoVideo: null,
      status: "published",
      builtInVersion: "v1",
      sortWeight: 10,
      unlockPricePoints: 0,
      steps: [
        {
          id: "nose-step-1",
          seq: 1,
          sequenceLabel: "STEP 1",
          title: "术前正面",
          summary: null,
          visiblePrompt: "上传正脸照",
          hasServerPrompt: true,
          allowUserPromptInput: false,
          stepKind: "generate",
          modelId: "gemini-nano-banana-2",
          modelRouteId: "beauty-main",
          aspectRatio: "16:9",
          imageSize: "2K",
          generateCount: 2,
          dependsOn: [],
          inputSlots: ["人像参考图"],
          qualityLabel: "影像模型 · 16:9 · 2K · 2张",
          requiresSpecialHandling: false,
          // 模拟意外带入的服务端机密字段
          serverPrompt: "SECRET_SERVER_PROMPT_DO_NOT_LEAK",
          systemPrompt: "SECRET_SYSTEM_PROMPT_DO_NOT_LEAK",
          instruction: "SECRET_INSTRUCTION",
          sceneCandidates: ["SECRET_SCENE"],
          poseCandidates: ["SECRET_POSE"],
          hiddenReferenceUrls: ["https://internal.example.com/secret.png"],
        },
      ],
    } as unknown as PublicWorkflowSource

    const dto = toPublicWorkflowDTO(poisoned)
    const serialized = JSON.stringify(dto)

    expect(serialized).not.toContain("serverPrompt")
    expect(serialized).not.toContain("systemPrompt")
    expect(serialized).not.toContain("SECRET_SERVER_PROMPT")
    expect(serialized).not.toContain("SECRET_INSTRUCTION")
    expect(serialized).not.toContain("SECRET_SCENE")
    expect(serialized).not.toContain("SECRET_POSE")
    expect(serialized).not.toContain("hiddenReferenceUrls")
    expect(dto.steps[0]?.hasServerPrompt).toBe(true)
    expect(dto.steps[0]?.inputSlots).toHaveLength(1)
    expect(dto.steps[0]?.inputSlots[0]?.label).toBe("人像参考图")

    const payload = buildAutomationWorkflowsPayload([poisoned], false)
    expect(payload.total).toBe(1)
    expect(payload.catalogRevision).toContain("nose-demo:1:v1")
    expect(JSON.stringify(payload)).not.toContain("serverPrompt")
  })
})

describe("workflow-catalog admin CRUD validation", () => {
  const validStep1 = {
    id: "wf-step-1",
    seq: 1,
    title: "步骤一",
    visiblePrompt: "上传照片",
    systemPrompt: "服务端隐藏系统指令",
    instruction: "主指令文案",
    sceneCandidates: ["场景候选 A"],
    poseCandidates: ["姿态候选 A"],
    modelId: "gemini-nano-banana-2",
    modelRouteId: "beauty-main",
    aspectRatio: "16:9",
    imageSize: "2K",
    generateCount: 2,
    dependsOn: [],
    inputSlots: ["人像参考图"],
  }

  it("parses valid create payload with DAG steps and prompt segments", () => {
    const parsed = parseAdminWorkflowCreateInput({
      id: "custom-nose-v1",
      title: "自定义鼻部流程",
      subtitle: "鼻",
      status: "draft",
      sortWeight: 5,
      unlockPricePoints: 9800,
      steps: [
        validStep1,
        {
          ...validStep1,
          id: "wf-step-2",
          seq: 2,
          title: "步骤二",
          dependsOn: ["wf-step-1"],
          hiddenReferenceUrls: ["https://cdn.example.com/hidden.webp"],
        },
      ],
    })

    expect(parsed.id).toBe("custom-nose-v1")
    expect(parsed.steps).toHaveLength(2)
    expect(parsed.steps[0]?.hasServerPrompt).toBe(true)
    expect(parsed.steps[0]?.systemPrompt).toBe("服务端隐藏系统指令")
    expect(parsed.steps[1]?.dependsOn).toEqual(["wf-step-1"])
    expect(parsed.steps[1]?.hiddenReferenceUrls).toEqual(["https://cdn.example.com/hidden.webp"])
  })

  it("rejects cyclic step dependencies with INVALID_PARAM", () => {
    expect(() =>
      parseAdminWorkflowCreateInput({
        id: "cycle-wf",
        title: "循环依赖测试",
        steps: [
          { ...validStep1, id: "s1", seq: 1, dependsOn: ["s2"] },
          { ...validStep1, id: "s2", seq: 2, dependsOn: ["s1"] },
        ],
      }),
    ).toThrow(new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.cyclicDependency))
  })

  it("rejects missing dependency target or self-dependency", () => {
    expect(() =>
      parseAdminWorkflowCreateInput({
        id: "bad-dep-wf",
        title: "不存在依赖",
        steps: [{ ...validStep1, id: "s1", seq: 1, dependsOn: ["ghost"] }],
      }),
    ).toThrow(new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.invalidDependency))
  })

  it("rejects empty patch payload and allows partial metadata patch", () => {
    expect(() => parseAdminWorkflowUpdateInput({})).toThrow(AppError)

    const patch = parseAdminWorkflowUpdateInput({
      title: "改名后的工作流",
      status: "published",
      sortWeight: 99,
    })
    expect(patch).toEqual({
      title: "改名后的工作流",
      status: "published",
      sortWeight: 99,
    })
  })
})
