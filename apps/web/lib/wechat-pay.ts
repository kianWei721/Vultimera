import { createDecipheriv, createPrivateKey, createPublicKey, randomBytes, sign, verify, X509Certificate, type KeyObject } from "node:crypto"
import { AppError, RECHARGE_COPY } from "@moto/shared"
import { z } from "zod"

type WechatConfig = {
  appId: string
  merchantId: string
  merchantSerial: string
  merchantKey: KeyObject
  apiKey: Buffer
  notifyUrl: string
  platformSerial: string
  platformKey: KeyObject
}

function pemOrDer(encoded: string) {
  const value = encoded.replaceAll("\\n", "\n")
  if (value.startsWith("-----BEGIN ")) return value
  const decoded = Buffer.from(value, "base64")
  return decoded.toString("utf8", 0, 11) === "-----BEGIN " ? decoded.toString("utf8") : decoded
}

function platformPublicKey(publicKey: string | undefined, certificate: string | undefined) {
  if (publicKey) {
    const data = pemOrDer(publicKey)
    return typeof data === "string"
      ? createPublicKey(data)
      : createPublicKey({ key: data, format: "der", type: "spki" })
  }
  return certificate ? new X509Certificate(pemOrDer(certificate)).publicKey : null
}

function getWechatConfig(): WechatConfig | null {
  const appId = process.env.WECHAT_APPID?.trim()
  const merchantId = process.env.WECHAT_MCHID?.trim()
  const merchantSerial = process.env.WECHAT_SERIAL_NO?.trim()
  const privateKey = process.env.WECHAT_PRIVATE_KEY?.trim()
  const apiKey = process.env.WECHAT_API_V3_KEY
  const notifyUrl = process.env.WECHAT_NOTIFY_URL?.trim()
  const platformSerial = process.env.WECHAT_PLATFORM_SERIAL?.trim()
  if (!appId || !merchantId || !merchantSerial || !privateKey || !apiKey || !notifyUrl || !platformSerial) return null
  if (!/^[A-Za-z0-9]+$/.test(appId) || !/^\d+$/.test(merchantId) ||
      !/^[0-9A-Fa-f]+$/.test(merchantSerial) || !/^[A-Za-z0-9_]+$/.test(platformSerial)) return null
  if (Buffer.byteLength(apiKey) !== 32) return null
  try {
    const url = new URL(notifyUrl)
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
        !url.pathname.endsWith("/api/payments/wechat/notify")) return null
    const data = pemOrDer(privateKey)
    const merchantKey = typeof data === "string"
      ? createPrivateKey(data)
      : createPrivateKey({ key: data, format: "der", type: "pkcs8" })
    const platformKey = platformPublicKey(
      process.env.WECHAT_PLATFORM_PUBLIC_KEY?.trim(), process.env.WECHAT_PLATFORM_CERT?.trim(),
    )
    if (merchantKey.asymmetricKeyType !== "rsa" || platformKey?.asymmetricKeyType !== "rsa") return null
    return { appId, merchantId, merchantSerial, merchantKey, apiKey: Buffer.from(apiKey), notifyUrl, platformSerial, platformKey }
  } catch {
    return null
  }
}

export function isWechatEnabled() {
  return process.env.WECHAT_ENABLED === "true" && getWechatConfig() !== null
}

export function requireWechat({ existingOrder = false } = {}) {
  const config = existingOrder || process.env.WECHAT_ENABLED === "true" ? getWechatConfig() : null
  if (!config) throw new AppError("PAYMENT_UNAVAILABLE", RECHARGE_COPY.wechatUnavailable)
  return config
}

const WECHAT_GATEWAY = "https://api.mch.weixin.qq.com"
const NATIVE_ORDER_PATH = "/v3/pay/transactions/native"
const SIGNATURE_ALGORITHM = "RSA-SHA256"
const MAX_SIGNATURE_AGE_SECONDS = 300
export const MAX_WECHAT_NOTIFY_BYTES = 64 * 1024

export function wechatRequestMessage(method: string, path: string, timestamp: string | number, nonce: string, body: string) {
  return [method, path, timestamp, nonce, body, ""].join("\n")
}

function platformSignatureMatches(config: WechatConfig, headers: Headers, body: Buffer) {
  const serial = headers.get("Wechatpay-Serial")
  const signature = headers.get("Wechatpay-Signature")
  const timestamp = headers.get("Wechatpay-Timestamp")
  const nonce = headers.get("Wechatpay-Nonce")
  if (serial !== config.platformSerial || !signature || !timestamp || !nonce ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) return false
  const message = Buffer.concat([Buffer.from(timestamp + "\n" + nonce + "\n"), body, Buffer.from("\n")])
  return verify(SIGNATURE_ALGORITHM, message, config.platformKey, Buffer.from(signature, "base64"))
}

function hasFreshTimestamp(headers: Headers) {
  const timestamp = headers.get("Wechatpay-Timestamp")
  if (!timestamp || !/^[0-9]+$/.test(timestamp)) return false
  const seconds = Number(timestamp)
  return Number.isSafeInteger(seconds) && Math.abs(Math.floor(Date.now() / 1000) - seconds) <= MAX_SIGNATURE_AGE_SECONDS
}

async function requestWechat(config: WechatConfig, method: "GET" | "POST", path: string, body = "") {
  const timestamp = Math.floor(Date.now() / 1000)
  const nonce = randomBytes(16).toString("hex")
  const message = wechatRequestMessage(method, path, timestamp, nonce, body)
  const signature = sign(SIGNATURE_ALGORITHM, Buffer.from(message), config.merchantKey).toString("base64")
  const authorization = [
    'mchid="' + config.merchantId + '"',
    'nonce_str="' + nonce + '"',
    'signature="' + signature + '"',
    'timestamp="' + timestamp + '"',
    'serial_no="' + config.merchantSerial + '"',
  ].join(",")
  const response = await fetch(WECHAT_GATEWAY + path, {
    method,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "Wechatpay-Serial": config.platformSerial,
      Authorization: "WECHATPAY2-SHA256-RSA2048 " + authorization,
    },
    body: method === "POST" ? body : undefined,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new AppError("UPSTREAM_ERROR", RECHARGE_COPY.wechatProviderError)
  const raw = Buffer.from(await response.arrayBuffer())
  if (!platformSignatureMatches(config, response.headers, raw) || !hasFreshTimestamp(response.headers)) {
    throw new AppError("UPSTREAM_ERROR", RECHARGE_COPY.wechatProviderError)
  }
  return JSON.parse(raw.toString("utf8")) as unknown
}

const nativeOrderSchema = z.object({
  // 已验签的链接交给前端编码，平台可调整路径及查询参数。
  code_url: z.string().max(512).regex(/^weixin:\/\/[!-~]+$/),
})

export async function createWechatNativeOrder(config: WechatConfig, order: {
  tenantId: string
  id: string
  outTradeNo: string
  amountCny: number
}) {
  const body = JSON.stringify({
    appid: config.appId,
    mchid: config.merchantId,
    description: [RECHARGE_COPY.title, order.amountCny, RECHARGE_COPY.yuan].join(" "),
    out_trade_no: order.outTradeNo,
    notify_url: config.notifyUrl,
    amount: { total: order.amountCny * 100, currency: "CNY" },
    attach: order.tenantId + ":" + order.id,
  })
  try {
    const result = nativeOrderSchema.parse(await requestWechat(config, "POST", NATIVE_ORDER_PATH, body))
    return result.code_url
  } catch {
    throw new AppError("UPSTREAM_ERROR", RECHARGE_COPY.wechatProviderError)
  }
}

const wechatTradeIdentitySchema = z.object({
  appid: z.string(),
  mchid: z.string(),
  out_trade_no: z.string().regex(/^[0-9a-f]{32}$/),
  trade_type: z.literal("NATIVE").optional(),
})
const successfulWechatTradeSchema = wechatTradeIdentitySchema.extend({
  trade_state: z.literal("SUCCESS"),
  transaction_id: z.string().min(1).max(64),
  amount: z.object({ total: z.number().int().positive().safe(), currency: z.literal("CNY").optional() }),
})
const wechatNotifySchema = z.object({
  event_type: z.literal("TRANSACTION.SUCCESS"),
  resource: z.object({
    algorithm: z.literal("AEAD_AES_256_GCM"),
    ciphertext: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/),
    nonce: z.string().refine((value) => Buffer.byteLength(value) === 12),
    associated_data: z.string().optional(),
  }),
})

function belongsToMerchant(config: WechatConfig, trade: z.infer<typeof wechatTradeIdentitySchema>) {
  return trade.appid === config.appId && trade.mchid === config.merchantId
}

export function verifyWechatNotify(config: WechatConfig, headers: Headers, body: string | Buffer) {
  const raw = Buffer.from(body)
  if (raw.length > MAX_WECHAT_NOTIFY_BYTES) throw new AppError("INVALID_PARAM")
  if (!platformSignatureMatches(config, headers, raw)) {
    throw new AppError("UNAUTHENTICATED", RECHARGE_COPY.wechatNotifyRejected)
  }
  if (!hasFreshTimestamp(headers)) {
    throw new AppError("UNAUTHENTICATED", RECHARGE_COPY.wechatNotifyRejected)
  }
  let trade: z.infer<typeof successfulWechatTradeSchema>
  try {
    const { resource } = wechatNotifySchema.parse(JSON.parse(raw.toString("utf8")))
    const ciphertext = Buffer.from(resource.ciphertext, "base64")
    const tagLength = 16
    if (ciphertext.length <= tagLength) throw new AppError("INVALID_PARAM")
    const decipher = createDecipheriv("aes-256-gcm", config.apiKey, Buffer.from(resource.nonce))
    decipher.setAAD(Buffer.from(resource.associated_data ?? ""))
    decipher.setAuthTag(ciphertext.subarray(-tagLength))
    const plain = Buffer.concat([decipher.update(ciphertext.subarray(0, -tagLength)), decipher.final()])
    trade = successfulWechatTradeSchema.parse(JSON.parse(plain.toString("utf8")))
  } catch {
    throw new AppError("INVALID_PARAM")
  }
  if (!belongsToMerchant(config, trade)) throw new AppError("FORBIDDEN")
  return trade
}

const wechatQueryTradeSchema = wechatTradeIdentitySchema.extend({
  trade_state: z.string().min(1),
})

type QueryTrade = z.infer<typeof wechatQueryTradeSchema> & {
  amount?: z.infer<typeof successfulWechatTradeSchema>["amount"]
}

export async function queryWechatTrade(config: WechatConfig, outTradeNo: string): Promise<QueryTrade> {
  const query = new URLSearchParams({ mchid: config.merchantId })
  const path = "/v3/pay/transactions/out-trade-no/" + encodeURIComponent(outTradeNo) + "?" + query.toString()
  try {
    const payload = await requestWechat(config, "GET", path)
    const result = wechatQueryTradeSchema.parse(payload)
    if (result.out_trade_no !== outTradeNo || !belongsToMerchant(config, result)) {
      throw new AppError("UPSTREAM_ERROR", RECHARGE_COPY.wechatProviderError)
    }
    return result.trade_state === "SUCCESS" ? successfulWechatTradeSchema.parse(payload) : result
  } catch {
    throw new AppError("UPSTREAM_ERROR", RECHARGE_COPY.wechatProviderError)
  }
}
