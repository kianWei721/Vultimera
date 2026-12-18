import { createCipheriv } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { verifyWechatNotify } from "./wechat-pay"
import { platformHeaders, wechatConfig, wechatOrder } from "./wechat-pay.test-fixtures"

const transaction = {
  appid: wechatConfig.appId,
  mchid: wechatConfig.merchantId,
  out_trade_no: wechatOrder.outTradeNo,
  transaction_id: "4200000000000000000000000001",
  trade_state: "SUCCESS",
  amount: { total: 10_000, currency: "CNY" },
}

function encryptedNotification(plain = transaction) {
  const nonce = "local-iv-001"
  const associatedData = "transaction"
  const cipher = createCipheriv("aes-256-gcm", wechatConfig.apiKey, nonce)
  cipher.setAAD(Buffer.from(associatedData))
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(plain), "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64")
  return JSON.stringify({
    id: "event-local-1",
    event_type: "TRANSACTION.SUCCESS",
    resource: { algorithm: "AEAD_AES_256_GCM", ciphertext, nonce, associated_data: associatedData },
  })
}

describe("微信支付通知验签与解密", () => {
  it("平台签名可信时解密真实 AES-GCM 格式的交易通知", () => {
    const body = encryptedNotification()
    expect(verifyWechatNotify(wechatConfig, platformHeaders(body), Buffer.from(body))).toMatchObject(transaction)
  })

  it("原始报文改一个字节时拒绝验签，即使 JSON 仍有效", () => {
    const body = encryptedNotification()
    const tampered = body.replace("event-local-1", "event-local-2")
    expect(() => verifyWechatNotify(wechatConfig, platformHeaders(body), tampered)).toThrow(
      expect.objectContaining({ status: 401 }),
    )
  })

  it("来自未知平台证书或公钥 ID 的通知拒绝验签", () => {
    const body = encryptedNotification()
    const headers = platformHeaders(body)
    headers.set("Wechatpay-Serial", "PUB_KEY_ID_OTHER")
    expect(() => verifyWechatNotify(wechatConfig, headers, body)).toThrow(expect.objectContaining({ status: 401 }))
  })

  describe("通知时间窗口", () => {
    beforeEach(() => {
      // 签名和验签必须读取同一秒，避免运行跨秒时把 301 秒偏差缩成 300 秒。
      vi.useFakeTimers({ toFake: ["Date"] })
      vi.setSystemTime(new Date("2026-01-01T00:00:00.999Z"))
    })
    afterEach(() => { vi.useRealTimers() })

    it.each([-300, 300])("签名正确且时间偏差 %i 秒时接受", (offset) => {
      const body = encryptedNotification()
      const timestamp = Math.floor(Date.now() / 1_000) + offset
      expect(verifyWechatNotify(wechatConfig, platformHeaders(body, timestamp), body)).toMatchObject(transaction)
    })

    it.each([-301, 301])("签名正确但时间偏差 %i 秒时拒绝", (offset) => {
      const body = encryptedNotification()
      const timestamp = Math.floor(Date.now() / 1_000) + offset
      expect(() => verifyWechatNotify(wechatConfig, platformHeaders(body, timestamp), body)).toThrow(
        expect.objectContaining({ status: 401 }),
      )
    })
  })

  it("平台签名正确但 GCM 认证标签被篡改时拒绝", () => {
    const envelope = JSON.parse(encryptedNotification())
    const ciphertext = Buffer.from(envelope.resource.ciphertext, "base64")
    ciphertext[ciphertext.length - 1] = ciphertext[ciphertext.length - 1]! ^ 1
    envelope.resource.ciphertext = ciphertext.toString("base64")
    const body = JSON.stringify(envelope)
    expect(() => verifyWechatNotify(wechatConfig, platformHeaders(body), body)).toThrow()
  })

  it("签名及解密都正确的其他商户交易不能结算", () => {
    const body = encryptedNotification({ ...transaction, mchid: "9999999999" })
    expect(() => verifyWechatNotify(wechatConfig, platformHeaders(body), body)).toThrow()
  })
})
