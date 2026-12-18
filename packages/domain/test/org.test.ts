import { describe, expect, it } from "vitest"
import { AppError } from "@moto/shared"
import {
  canGenerateWithTenantRole,
  canManageOrgMembers,
  canModifyMemberRole,
  evaluateMemberMonthlyQuota,
  parseCreateInviteInput,
  parseRedeemInviteCode,
  parseUpdateOrgMemberInput,
} from "../src/org"

describe("T18 org RBAC & member monthly quota", () => {
  it("五角色权限矩阵：仅 platform_owner/tenant_owner/tenant_admin 可管成员，designer/viewer 禁止", () => {
    expect(canManageOrgMembers("platform_owner")).toBe(true)
    expect(canManageOrgMembers("tenant_owner")).toBe(true)
    expect(canManageOrgMembers("tenant_admin")).toBe(true)
    expect(canManageOrgMembers("designer")).toBe(false)
    expect(canManageOrgMembers("viewer")).toBe(false)

    expect(canGenerateWithTenantRole("designer")).toBe(true)
    expect(canGenerateWithTenantRole("tenant_admin")).toBe(true)
    expect(canGenerateWithTenantRole("viewer")).toBe(false)

    // tenant_admin 不能修改 tenant_owner 或把别人提权为 tenant_owner
    expect(canModifyMemberRole("tenant_admin", "designer", "viewer")).toBe(true)
    expect(canModifyMemberRole("tenant_admin", "tenant_owner", "designer")).toBe(false)
    expect(canModifyMemberRole("tenant_admin", "designer", "tenant_owner")).toBe(false)
    expect(canModifyMemberRole("tenant_owner", "designer", "tenant_admin")).toBe(true)
  })

  it("成员月度额度判定：留空不限；已用+预扣+本次超额时拒绝", () => {
    expect(
      evaluateMemberMonthlyQuota({
        pointQuota: null,
        settledPointsThisMonth: 5000,
        activeReservedPointsThisMonth: 100,
        requiredPoints: 50,
      }).allowed,
    ).toBe(true)

    const exact = evaluateMemberMonthlyQuota({
      pointQuota: 50,
      settledPointsThisMonth: 30,
      activeReservedPointsThisMonth: 4,
      requiredPoints: 16,
    })
    expect(exact.allowed).toBe(true)
    expect(exact.remainingPoints).toBe(16)

    const over = evaluateMemberMonthlyQuota({
      pointQuota: 50,
      settledPointsThisMonth: 30,
      activeReservedPointsThisMonth: 5,
      requiredPoints: 16,
    })
    expect(over.allowed).toBe(false)
    expect(over.remainingPoints).toBe(15)
  })

  it("邀请码与成员更新入参严格校验", () => {
    expect(parseCreateInviteInput({ role: "designer", maxUses: 5, expiresInHours: 48 })).toEqual({
      role: "designer",
      maxUses: 5,
      expiresInHours: 48,
    })
    expect(() => parseCreateInviteInput({ role: "tenant_owner", maxUses: 1 })).toThrow(AppError)
    expect(() => parseCreateInviteInput({ role: "designer", maxUses: 0 })).toThrow(AppError)

    expect(parseRedeemInviteCode({ code: "  ab12-cd34 " })).toBe("AB12-CD34")
    expect(() => parseRedeemInviteCode({ code: "1" })).toThrow(AppError)

    expect(parseUpdateOrgMemberInput({ role: "designer", pointQuota: 100, department: "设计一组" })).toEqual({
      role: "designer",
      pointQuota: 100,
      department: "设计一组",
    })
    expect(parseUpdateOrgMemberInput({ pointQuota: null })).toEqual({ pointQuota: null })
    expect(() => parseUpdateOrgMemberInput({ pointQuota: -1 })).toThrow(AppError)
    expect(() => parseUpdateOrgMemberInput({})).toThrow(AppError)
  })
})
