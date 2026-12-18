import { beforeEach, describe, expect, it, vi } from "vitest"
import { applyRechargeStatus, auditWechatPaymentRejection, getWechatPaymentRechargeOrder } from "@moto/db"
import { processWechatNotify } from "./recharge"
import { wechatConfig, wechatOrder } from "./wechat-pay.test-fixtures"

const database = vi.hoisted(() => ({
  applyRechargeStatus: vi.fn(),
  auditWechatPaymentRejection: vi.fn(),
  getWechatPaymentRechargeOrder: vi.fn(),
}))

vi.mock("@moto/db", () => database)
vi.mock("./wechat-pay", () => ({
  requireWechat: () => wechatConfig,
  verifyWechatNotify: () => ({
    out_trade_no: wechatOrder.outTradeNo,
    amount: { total: 10_001 },
  }),
}))

describe("微信充值通知结算", () => {
  beforeEach(() => vi.clearAllMocks())

  it("已验签的通知与订单相差一分时返回 403，审计分值并跳过结算", async () => {
    database.getWechatPaymentRechargeOrder.mockResolvedValueOnce(wechatOrder)
    await expect(processWechatNotify(new Headers(), Buffer.alloc(0))).rejects.toMatchObject({ status: 403 })

    expect(getWechatPaymentRechargeOrder).toHaveBeenCalledWith(wechatOrder.outTradeNo)
    expect(auditWechatPaymentRejection).toHaveBeenCalledWith({
      reason: "amount",
      order: { tenantId: wechatOrder.tenantId, id: wechatOrder.id, expectedCents: 10_000, receivedCents: 10_001 },
    })
    expect(applyRechargeStatus).not.toHaveBeenCalled()
  })
})
