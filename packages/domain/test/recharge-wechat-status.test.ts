import { describe, expect, it } from "vitest"
import { wechatRechargeStatus } from "../src/recharge"

describe("微信查单状态映射", () => {
  it.each([
    ["SUCCESS", "paid"],
    ["CLOSED", "closed"],
    ["REVOKED", "closed"],
    ["PAYERROR", "closed"],
    ["NOTPAY", null],
    ["USERPAYING", null],
  ])("将 %s 映射为 %s", (tradeState, expected) => {
    expect(wechatRechargeStatus(tradeState!)).toBe(expected)
  })
})
