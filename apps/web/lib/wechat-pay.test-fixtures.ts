import { generateKeyPairSync, sign } from "node:crypto"

export const merchantKeys = generateKeyPairSync("rsa", { modulusLength: 2048 })
export const platformKeys = generateKeyPairSync("rsa", { modulusLength: 2048 })

export const wechatConfig = {
  appId: "wx0123456789abcdef",
  merchantId: "1234567890",
  merchantSerial: "01AB",
  merchantKey: merchantKeys.privateKey,
  apiKey: Buffer.from("0123456789abcdef0123456789abcdef"),
  notifyUrl: "https://payments.example.test/api/payments/wechat/notify",
  platformSerial: "PUB_KEY_ID_123",
  platformKey: platformKeys.publicKey,
}

export const wechatOrder = {
  id: "fbfe4b31-ff58-4b73-8c76-d4286b5d552b",
  tenantId: "e4e87a69-951b-4622-ad50-ebdeed86289e",
  outTradeNo: "fbfe4b31ff584b738c76d4286b5d552b",
  amountCny: 100,
}

export function platformHeaders(body: string, timestamp = Math.floor(Date.now() / 1_000)) {
  const nonce = "platform-test-nonce"
  const signature = sign("RSA-SHA256", Buffer.from([timestamp, nonce, body, ""].join("\n")), platformKeys.privateKey)
  return new Headers({
    "Content-Type": "application/json",
    "Wechatpay-Timestamp": String(timestamp),
    "Wechatpay-Nonce": nonce,
    "Wechatpay-Signature": signature.toString("base64"),
    "Wechatpay-Serial": wechatConfig.platformSerial,
  })
}
