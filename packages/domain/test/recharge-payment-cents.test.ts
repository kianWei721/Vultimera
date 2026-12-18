import { describe, expect, it } from "vitest"
import { paymentCentsMatch } from "../src/recharge"

describe("微信充值金额以整数分匹配", () => {
  it("10000 分对应 100 元", () => {
    expect(paymentCentsMatch(10_000, 100)).toBe(true)
  })

  it.each([10_001, 100, 10_000.25, "10000", null, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    "拒绝错误金额或非安全整数 %s",
    (amount) => expect(paymentCentsMatch(amount, 100)).toBe(false),
  )
})
