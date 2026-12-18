import { describe, expect, it } from "vitest"
import { AppError } from "@moto/shared"
import {
  classifyAssetFolderGroup,
  parseAssetPatchInput,
  parsePersonalReferenceCreateInput,
  planGeneratedAssetCleanup,
  toAssetItemDTO,
} from "../src/assets"

describe("assets domain logic (T11)", () => {
  it("parses favorite and folder patch inputs and rejects empty/unsafe patches", () => {
    expect(parseAssetPatchInput({ favorite: true })).toEqual({ favorite: true })
    expect(parseAssetPatchInput({ folder: "workflows/鼻部" })).toEqual({
      folder: "/workflows/鼻部",
    })
    expect(() => parseAssetPatchInput({})).toThrow(AppError)
    expect(() => parseAssetPatchInput({ folder: "/workflows/../evil" })).toThrow(AppError)
    expect(() => parseAssetPatchInput({ favorite: "yes" })).toThrow(AppError)
  })

  it("plans generated asset cleanup keeping newest N and preserving non-generated uploads", () => {
    const items = [
      { id: "g1", taskId: "t1", createdAt: "2026-11-24T01:00:00Z" },
      { id: "g2", taskId: "t2", createdAt: "2026-11-24T02:00:00Z" },
      { id: "upload-old", taskId: null, createdAt: "2026-11-23T00:00:00Z" },
      { id: "g3", taskId: "t3", createdAt: "2026-11-24T03:00:00Z" },
      { id: "g4", taskId: "t4", createdAt: "2026-11-24T04:00:00Z" },
    ]
    const toDelete = planGeneratedAssetCleanup(items, 2)
    // 只删最早的 2 张生成图（g2, g1），绝不删个人上传图 upload-old
    expect(toDelete.sort()).toEqual(["g1", "g2"])
  })

  it("classifies folder groups and validates personal reference inputs", () => {
    expect(classifyAssetFolderGroup("/workflows/鼻部案例", "t1")).toBe("workflows")
    expect(classifyAssetFolderGroup("/store/nose", null)).toBe("store")
    expect(classifyAssetFolderGroup("/personal/portrait", null)).toBe("personal")

    const ref = parsePersonalReferenceCreateInput({
      category: "outfit",
      url: "/api/uploads/00000000-0000-0000-0000-000000000001",
    })
    expect(ref.category).toBe("outfit")
    expect(() => parsePersonalReferenceCreateInput({ category: "invalid", url: "https://a.b/1.png" })).toThrow(AppError)

    const dto = toAssetItemDTO({
      id: "a1",
      taskId: "t1",
      folder: "/workflows/nose",
      storageKey: "tenants/x/a1.webp",
      width: 1024,
      height: 1024,
      bytes: 12000n,
      favorite: true,
      meta: { url: "https://cdn.local/a1.webp", workflowId: "nose-wf", stepId: "s1" },
      createdAt: new Date("2026-11-24T00:00:00Z"),
    })
    expect(dto.url).toBe("https://cdn.local/a1.webp")
    expect(dto.workflowId).toBe("nose-wf")
    expect(dto.bytes).toBe(12000)
  })
})
