import { describe, expect, it } from "vitest"
import { DEFAULT_MODEL_CATALOG } from "@moto/shared"
import { calculateGeneratePoints, hasGenerateAccess, resolveGenerateRoute } from "../src/generate"

describe("generate 业务规则（权限 + 线路 + 计价）", () => {
  it("权限判定覆盖管理员/永久权/权限卡/会员四层，全无则拒绝", () => {
    expect(hasGenerateAccess({ role: "user", permanentAccess: false, accessCardPurchased: false, membershipPlanId: "none" })).toBe(false)
    expect(hasGenerateAccess({ role: "admin", permanentAccess: false, accessCardPurchased: false, membershipPlanId: "none" })).toBe(true)
    expect(hasGenerateAccess({ role: "user", permanentAccess: true, accessCardPurchased: false, membershipPlanId: "none" })).toBe(true)
    expect(hasGenerateAccess({ role: "user", permanentAccess: false, accessCardPurchased: true, membershipPlanId: "none" })).toBe(true)
    expect(hasGenerateAccess({ role: "user", permanentAccess: false, accessCardPurchased: false, membershipPlanId: "pro" })).toBe(true)
  })

  it("按 (model, route) 精准匹配目录，错配返回 null", () => {
    const ok = resolveGenerateRoute(DEFAULT_MODEL_CATALOG, "gemini-nano-banana-2", "beauty-main")
    expect(ok?.route.maxRef).toBe(6)

    expect(resolveGenerateRoute(DEFAULT_MODEL_CATALOG, "gemini-nano-banana-2", "reasoning-pro-main")).toBeNull()
    expect(resolveGenerateRoute(DEFAULT_MODEL_CATALOG, "non-existent", "beauty-main")).toBeNull()
  })

  it("按尺寸档位与张数精确计算预扣积分（对齐 PRD §1.2）", () => {
    const beauty = resolveGenerateRoute(DEFAULT_MODEL_CATALOG, "gemini-nano-banana-2", "beauty-main")!
    expect(calculateGeneratePoints(beauty.route, "2K", 1)).toBe(16)
    expect(calculateGeneratePoints(beauty.route, "4K", 2)).toBe(44)

    const pro = resolveGenerateRoute(DEFAULT_MODEL_CATALOG, "gpt-image-2-full", "reasoning-pro-main")!
    expect(calculateGeneratePoints(pro.route, "2K", 3)).toBe(45)
    expect(calculateGeneratePoints(pro.route, "4K", 1)).toBe(30)
  })
})
