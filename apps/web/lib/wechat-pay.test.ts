import { verify } from "node:crypto"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createWechatNativeOrder, wechatRequestMessage } from "./wechat-pay"
import { merchantKeys, platformHeaders, wechatConfig, wechatOrder } from "./wechat-pay.test-fixtures"

describe("微信 Native 下单", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("GET 空请求体仍保留末尾换行", () => {
    const path = "/v3/pay/transactions/out-trade-no/123456?mchid=1234567890"
    const actual = wechatRequestMessage("GET", path, "1700000000", "nonce", "")
    expect(Buffer.from(actual)).toEqual(
      Buffer.from("GET\n/v3/pay/transactions/out-trade-no/123456?mchid=1234567890\n1700000000\nnonce\n\n"),
    )
  })

  it("POST 中文请求体按 UTF-8 原样进入签名串", () => {
    const actual = wechatRequestMessage("POST", "/v3/pay/transactions/native", "1700000000", "nonce", '{"description":"积分充值"}')
    expect(Buffer.from(actual)).toEqual(
      Buffer.from('POST\n/v3/pay/transactions/native\n1700000000\nnonce\n{"description":"积分充值"}\n'),
    )
  })

  it.each(["weixin://wxpay/bizpayurl?pr=local-fixture", "weixin://wxpay/bizpayurl/up?pr=local-fixture&groupid=00"])(
    "用商户密钥签名并返回平台的二维码内容 %s", async (codeUrl) => {
      const responseBody = JSON.stringify({ code_url: codeUrl })
      const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        expect(String(input)).toBe("https://api.mch.weixin.qq.com/v3/pay/transactions/native")
        expect(init?.method).toBe("POST")
        expect(JSON.parse(String(init?.body))).toMatchObject({
          appid: wechatConfig.appId,
          mchid: wechatConfig.merchantId,
          out_trade_no: wechatOrder.outTradeNo,
          amount: { total: 10_000, currency: "CNY" },
          notify_url: wechatConfig.notifyUrl,
          attach: wechatOrder.tenantId + ":" + wechatOrder.id,
        })
        const authorization = new Headers(init?.headers).get("authorization") ?? ""
        expect(authorization).toMatch(/^WECHATPAY2-SHA256-RSA2048 /)
        const fields = Object.fromEntries(
          Array.from(authorization.matchAll(/(\w+)="([^"]+)"/g), ([, name, value]) => [name, value]),
        )
        expect(fields).toMatchObject({ mchid: wechatConfig.merchantId, serial_no: wechatConfig.merchantSerial })
        expect(fields.nonce_str).toMatch(/^[0-9a-f]{32}$/)
        expect(fields.timestamp).toMatch(/^\d{10}$/)
        const message = ["POST", "/v3/pay/transactions/native", fields.timestamp, fields.nonce_str, init?.body, ""].join("\n")
        expect(verify("RSA-SHA256", Buffer.from(message), merchantKeys.publicKey, Buffer.from(fields.signature!, "base64"))).toBe(true)
        return new Response(responseBody, { headers: platformHeaders(responseBody) })
      })
      vi.stubGlobal("fetch", fetchMock)
      await expect(createWechatNativeOrder(wechatConfig, wechatOrder)).resolves.toBe(codeUrl)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    },
  )

  it("上游不可用时返回 502 并提示用户使用支付宝", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("local transport failure")))
    await expect(createWechatNativeOrder(wechatConfig, wechatOrder)).rejects.toMatchObject({
      code: "UPSTREAM_ERROR",
      status: 502,
      message: "支付通道暂时不可用，请改用支付宝。",
    })
  })
})
