import { verify } from "node:crypto"
import { afterEach, describe, expect, it, vi } from "vitest"
import { queryWechatTrade } from "./wechat-pay"
import { merchantKeys, platformHeaders, wechatConfig, wechatOrder } from "./wechat-pay.test-fixtures"

const baseTrade = {
  appid: wechatConfig.appId,
  mchid: wechatConfig.merchantId,
  out_trade_no: wechatOrder.outTradeNo,
}

function signedResponse(result: object) {
  const body = JSON.stringify(result)
  return new Response(body, { headers: platformHeaders(body) })
}

describe("微信主动查单", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("签名覆盖实际发出的路径和 mchid 查询参数，成功响应提供整数分", async () => {
    const trade = { ...baseTrade, trade_state: "SUCCESS", amount: { total: 10_000, currency: "CNY" }, transaction_id: "local-paid" }
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const path = "/v3/pay/transactions/out-trade-no/" + wechatOrder.outTradeNo + "?mchid=" + wechatConfig.merchantId
      expect(String(input)).toBe("https://api.mch.weixin.qq.com" + path)
      expect(init?.method).toBe("GET")
      expect(init?.body).toBeUndefined()
      const authorization = new Headers(init?.headers).get("authorization") ?? ""
      const fields = Object.fromEntries(
        Array.from(authorization.matchAll(/(\w+)="([^"]+)"/g), ([, name, value]) => [name, value]),
      )
      const message = ["GET", path, fields.timestamp, fields.nonce_str, "", ""].join("\n")
      expect(verify("RSA-SHA256", Buffer.from(message), merchantKeys.publicKey, Buffer.from(fields.signature!, "base64"))).toBe(true)
      return signedResponse(trade)
    })
    vi.stubGlobal("fetch", fetchMock)
    await expect(queryWechatTrade(wechatConfig, wechatOrder.outTradeNo)).resolves.toMatchObject(trade)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each(["CLOSED", "REVOKED", "PAYERROR", "NOTPAY", "USERPAYING"])(
    "非成交状态 %s 无交易号也能返回",
    async (trade_state) => {
      const trade = { ...baseTrade, trade_state }
      const response = { ...trade, amount: { currency: "CNY" } }
      vi.stubGlobal("fetch", vi.fn(async () => signedResponse(response)))
      await expect(queryWechatTrade(wechatConfig, wechatOrder.outTradeNo)).resolves.toMatchObject(trade)
    },
  )

  it.each([
    { trade_state: "SUCCESS", transaction_id: "local-paid" },
    { trade_state: "SUCCESS", amount: { total: 10_000, currency: "CNY" } },
    { trade_state: "NOTPAY", out_trade_no: "a".repeat(32) },
    { trade_state: "NOTPAY", mchid: "9999999999" },
    { trade_state: "NOTPAY", appid: "wxabcdef0123456789" },
  ])("拒绝不完整的成功结果或身份不符的交易 %o", async (fields) => {
    vi.stubGlobal("fetch", vi.fn(async () => signedResponse({ ...baseTrade, ...fields })))
    await expect(queryWechatTrade(wechatConfig, wechatOrder.outTradeNo)).rejects.toMatchObject({ status: 502 })
  })

  it("响应正文未通过签名校验时拒绝查单", async () => {
    const body = JSON.stringify({ ...baseTrade, trade_state: "NOTPAY" })
    vi.stubGlobal("fetch", vi.fn(async () => new Response(body.replace("NOTPAY", "CLOSED"), { headers: platformHeaders(body) })))
    await expect(queryWechatTrade(wechatConfig, wechatOrder.outTradeNo)).rejects.toMatchObject({ status: 502 })
  })
})
