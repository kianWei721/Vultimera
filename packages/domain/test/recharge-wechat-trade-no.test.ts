import { describe, expect, it } from "vitest"
import { parseRechargeTradeNo, rechargeTradeNo, wechatTradeNo } from "../src/recharge"

describe("微信与支付宝的充值单号", () => {
  const orderId = "fbfe4b31-ff58-4b73-8c76-d4286b5d552b"
  const tenantId = "e4e87a69-951b-4622-ad50-ebdeed86289e"

  it("微信只使用订单 UUID 的 32 位十六进制表示，重复计算结果相同", () => {
    const outTradeNo = wechatTradeNo(orderId)
    expect(outTradeNo).toMatch(/^[0-9a-f]{32}$/)
    expect(outTradeNo).toBe(orderId.replaceAll("-", ""))
    expect(wechatTradeNo(orderId)).toBe(outTradeNo)
  })

  it("支付宝继续使用 64 位单号恢复租户与订单，拒绝微信短单号", () => {
    const outTradeNo = rechargeTradeNo(tenantId, orderId)
    expect(outTradeNo).toMatch(/^[0-9a-f]{64}$/)
    expect(parseRechargeTradeNo(outTradeNo)).toEqual({ tenantId, orderId })
    expect(parseRechargeTradeNo(wechatTradeNo(orderId))).toBeNull()
  })
})
