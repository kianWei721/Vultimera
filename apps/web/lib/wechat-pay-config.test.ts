import { generateKeyPairSync } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { isWechatEnabled, requireWechat } from "./wechat-pay"

const keys = generateKeyPairSync("rsa", { modulusLength: 2048 })
const settings = {
  WECHAT_ENABLED: "true",
  WECHAT_APPID: "wx0123456789abcdef",
  WECHAT_MCHID: "1234567890",
  WECHAT_SERIAL_NO: "01AB",
  WECHAT_PRIVATE_KEY: keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString().replaceAll("\n", "\\n"),
  WECHAT_API_V3_KEY: "0123456789abcdef0123456789abcdef",
  WECHAT_NOTIFY_URL: "https://payments.example.test/api/payments/wechat/notify",
  WECHAT_PLATFORM_SERIAL: "PUB_KEY_ID_123",
  WECHAT_PLATFORM_PUBLIC_KEY: keys.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
  WECHAT_PLATFORM_CERT: undefined,
}

describe("微信支付配置", () => {
  beforeEach(() => {
    for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value)
  })

  afterEach(() => vi.unstubAllEnvs())

  it("密钥和回调齐备时启用，兼容转义 PEM 与 base64 DER", () => {
    expect(isWechatEnabled()).toBe(true)
    expect(requireWechat()).toMatchObject({ appId: settings.WECHAT_APPID, merchantId: settings.WECHAT_MCHID })
  })

  it.each([
    ["WECHAT_ENABLED", "false"],
    ["WECHAT_MCHID", undefined],
    ["WECHAT_PRIVATE_KEY", "not-a-key"],
    ["WECHAT_PLATFORM_SERIAL", ""],
    ["WECHAT_PLATFORM_PUBLIC_KEY", ""],
    ["WECHAT_API_V3_KEY", "短密钥"],
    ["WECHAT_NOTIFY_URL", "http://payments.example.test/api/payments/wechat/notify"],
    ["WECHAT_NOTIFY_URL", "https://payments.example.test/api/payments/alipay/notify"],
    ["WECHAT_NOTIFY_URL", "https://payments.example.test/api/payments/wechat/notify?external=1"],
  ])("%s 配置无效时禁用并返回可读的业务错误（%s）", (name, value) => {
    vi.stubEnv(name, value)
    expect(isWechatEnabled()).toBe(false)
    try {
      requireWechat()
      expect.unreachable("配置无效时必须拒绝下单")
    } catch (error) {
      expect(error).toMatchObject({
        code: "PAYMENT_UNAVAILABLE",
        status: 422,
        message: "微信支付未开通，请使用支付宝。",
      })
    }
  })
})
