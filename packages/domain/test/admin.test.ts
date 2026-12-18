import { describe, expect, it } from "vitest"
import { AppError } from "@moto/shared"
import {
  parseAdminAnnouncementInput,
  parseAdminRouteUpdateInput,
  parseAdminUserListInput,
  parseAdminUserUpdateInput,
} from "../src/admin"

describe("admin domain validators (T16)", () => {
  it("enforces page >= 1 and pageSize <= 100", () => {
    expect(parseAdminUserListInput({})).toEqual({
      page: 1,
      pageSize: 20,
      search: undefined,
      status: undefined,
    })
    expect(parseAdminUserListInput({ page: 2, pageSize: 100, status: "active" })).toEqual({
      page: 2,
      pageSize: 100,
      search: undefined,
      status: "active",
    })
    expect(() => parseAdminUserListInput({ page: 1, pageSize: 101 })).toThrow(AppError)
    expect(() => parseAdminUserListInput({ page: 0, pageSize: 10 })).toThrow(AppError)
  })

  it("validates user update and points delta", () => {
    expect(parseAdminUserUpdateInput({ status: "disabled", pointsDelta: -50 })).toEqual({
      status: "disabled",
      pointsDelta: -50,
      adjustMemo: "admin_adjust",
    })
    expect(() => parseAdminUserUpdateInput({ pointsDelta: 0 })).toThrow(AppError)
    expect(() => parseAdminUserUpdateInput({})).toThrow(AppError)
  })

  it("validates route pricing update and announcement input", () => {
    const r = parseAdminRouteUpdateInput({
      routeId: "beauty-main",
      pricePoints: 25,
      priceOverride: { "1K": 25, "2K": 25, "4K": 40 },
    })
    expect(r.pricePoints).toBe(25)
    expect(r.priceOverride["4K"]).toBe(40)
    expect(() => parseAdminRouteUpdateInput({ routeId: "beauty-main", pricePoints: -1 })).toThrow(AppError)

    const a = parseAdminAnnouncementInput({ title: "系统升级", content: "新增工作流" })
    expect(a.active).toBe(true)
    expect(() => parseAdminAnnouncementInput({ title: "", content: "x" })).toThrow(AppError)
  })
})
