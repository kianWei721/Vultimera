import { describe, expect, it } from "vitest"
import {
  buildBootstrapPayload,
  buildModelCatalogFromRoutes,
  parseBootstrapView,
  sanitizeModelsForClient,
  sanitizeWorkflowsForClient,
} from "../src/bootstrap"
import type { SessionUser } from "@moto/shared"

const USER: SessionUser = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "tester@motoidea.test",
  phone: null,
  nickname: "Tester",
  role: "user",
  tenantId: null,
  tenantRole: null,
  pointsBalance: 100,
}

describe("parseBootstrapView", () => {
  it("空值默认 full，四种合法视图原样返回，非法值返回 null", () => {
    expect(parseBootstrapView(null)).toBe("full")
    expect(parseBootstrapView("")).toBe("full")
    expect(parseBootstrapView("minimal")).toBe("minimal")
    expect(parseBootstrapView("generate")).toBe("generate")
    expect(parseBootstrapView("assets")).toBe("assets")
    expect(parseBootstrapView("full")).toBe("full")
    expect(parseBootstrapView("secret")).toBeNull()
  })
})

describe("buildBootstrapPayload", () => {
  it("未登录时严格裁剪：currentUser=null，不含 models/workflows/snapshot，体积远小于 8KB", () => {
    const payload = buildBootstrapPayload({ view: "full", user: null })
    const raw = JSON.stringify(payload)

    expect(payload.currentUser).toBeNull()
    expect("snapshot" in payload).toBe(false)
    expect("workflows" in payload).toBe(false)
    expect("models" in payload.constants).toBe(false)
    expect("templates" in payload.constants).toBe(false)
    expect(payload.constants.aspectRatios).toHaveLength(10)
    expect(payload.constants.imageSizes).toHaveLength(3)
    expect(payload.constants.rechargePlans).toHaveLength(3)
    expect(Buffer.byteLength(raw, "utf8")).toBeLessThan(8000)
    expect(raw).not.toContain("serverPrompt")
    expect(raw).not.toContain("costPerImage")
  })

  it("已登录按 view 裁剪：minimal / assets / generate / full 各取所需", () => {
    const minimal = buildBootstrapPayload({ view: "minimal", user: USER })
    expect(minimal.currentUser?.id).toBe(USER.id)
    expect(minimal.snapshot).toBeNull()
    expect("workflows" in minimal).toBe(false)
    expect("models" in minimal.constants).toBe(false)

    const assets = buildBootstrapPayload({ view: "assets", user: USER })
    expect(assets.snapshot).toEqual({ assets: [], batches: [] })
    expect("workflows" in assets).toBe(false)
    expect("models" in assets.constants).toBe(false)

    const generate = buildBootstrapPayload({ view: "generate", user: USER })
    expect("models" in generate.constants).toBe(true)
    expect("templates" in generate.constants && generate.constants.templates).toHaveLength(16)
    expect("workflows" in generate).toBe(false)
    expect(generate.snapshot).toEqual({ canvases: [], tasks: [], assets: [], batches: [] })

    const full = buildBootstrapPayload({ view: "full", user: USER, workflows: [] })
    expect("workflows" in full).toBe(true)
    expect("models" in full.constants).toBe(true)
    expect("templates" in full.constants && full.constants.templates).toHaveLength(16)
  })

  it("脱敏函数强力剥离 costPerImage / serverPrompt / 候选池等内部字段", () => {
    const dirtyModels = [
      {
        id: "gemini-nano-banana-2",
        label: "影像模型",
        defaultAspectRatio: "16:9" as const,
        defaultImageSize: "2K" as const,
        routes: [
          {
            id: "beauty-main",
            label: "影像模型",
            pricePoints: 16,
            priceOverride: { "1K": 16, "2K": 16, "4K": 22 },
            maxRef: 6,
            costPerImage: 0.25,
            cost_per_image: 0.25,
            providerSecret: "sk-secret",
          },
        ],
      },
    ]
    const cleanModels = sanitizeModelsForClient(dirtyModels)
    const modelsJson = JSON.stringify(cleanModels)
    expect(modelsJson).not.toContain("costPerImage")
    expect(modelsJson).not.toContain("cost_per_image")
    expect(modelsJson).not.toContain("providerSecret")

    const dirtyWorkflows = [
      {
        id: "wf-1",
        title: "鼻部案例",
        subtitle: null,
        summary: null,
        coverImage: null,
        demoVideo: null,
        sortWeight: 10,
        unlockPricePoints: 0,
        steps: [
          {
            id: "s1",
            seq: 1,
            sequenceLabel: "STEP 1",
            title: "步骤一",
            summary: null,
            visiblePrompt: "可见提示",
            hasServerPrompt: true,
            allowUserPromptInput: false,
            stepKind: "generate",
            modelId: "gemini-nano-banana-2",
            modelRouteId: "beauty-main",
            aspectRatio: "3:4",
            imageSize: "2K",
            generateCount: 1,
            dependsOn: [],
            qualityLabel: null,
            serverPrompt: "TOP_SECRET_PROMPT",
            instruction: "SECRET_INSTRUCTION",
            sceneCandidates: ["SECRET_SCENE"],
            poseCandidates: ["SECRET_POSE"],
          },
        ],
      },
    ]
    const cleanWorkflows = sanitizeWorkflowsForClient(dirtyWorkflows)
    const wfJson = JSON.stringify(cleanWorkflows)
    expect(wfJson).not.toContain("serverPrompt")
    expect(wfJson).not.toContain("TOP_SECRET_PROMPT")
    expect(wfJson).not.toContain("SECRET_INSTRUCTION")
    expect(wfJson).not.toContain("SECRET_SCENE")
    expect(wfJson).not.toContain("SECRET_POSE")
  })

  it("buildModelCatalogFromRoutes 空表回落默认 4 模型，有库数据时按 modelId 聚合且不含成本", () => {
    const fallback = buildModelCatalogFromRoutes([])
    expect(fallback).toHaveLength(4)

    const grouped = buildModelCatalogFromRoutes([
      {
        id: "beauty-main",
        modelId: "gemini-nano-banana-2",
        label: "影像主线",
        capabilities: { maxRef: 6 },
        pricePoints: 18,
        priceOverride: { "1K": 16, "2K": 18, "4K": 26 },
      },
    ])
    expect(grouped).toHaveLength(1)
    expect(grouped[0]?.routes[0]).toEqual({
      id: "beauty-main",
      label: "影像主线",
      pricePoints: 18,
      priceOverride: { "1K": 16, "2K": 18, "4K": 26 },
      maxRef: 6,
    })
  })
})
