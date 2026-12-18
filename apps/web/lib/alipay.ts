import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto"
import { AppError, RECHARGE_COPY } from "@moto/shared"
import { z } from "zod"

const PROD_GATEWAY = "https://openapi.alipay.com/gateway.do"
const SANDBOX_GATEWAY = "https://openapi-sandbox.dl.alipaydev.com/gateway.do"
const ALGORITHM = "RSA-SHA256"
const chinaTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  dateStyle: "short",
  timeStyle: "medium",
  hourCycle: "h23",
})

interface AlipayConfig {
  appId: string
  sellerId: string
  privateKey: KeyObject
  publicKey: KeyObject
  notifyUrl: string
  gateway: string
}

function getAlipayConfig(): AlipayConfig | null {
  const appId = process.env.ALIPAY_APP_ID?.trim()
  const sellerId = process.env.ALIPAY_SELLER_ID?.trim()
  const privateKey = process.env.ALIPAY_PRIVATE_KEY?.trim().replaceAll("\\n", "\n")
  const publicKey = process.env.ALIPAY_PUBLIC_KEY?.trim().replaceAll("\\n", "\n")
  const notifyUrl = process.env.ALIPAY_NOTIFY_URL?.trim()
  if (!appId || !sellerId || !privateKey || !publicKey || !notifyUrl) return null
  if (!/^\d+$/.test(appId) || !/^\d+$/.test(sellerId)) return null
  try {
    const url = new URL(notifyUrl)
    if (
      url.protocol !== "https:" || url.search || url.hash || url.username || url.password ||
      !url.pathname.endsWith("/api/payments/alipay/notify") || url.hostname === "your_domain"
    ) return null
    const rsaPrivateKey = privateKey.startsWith("-----BEGIN")
      ? createPrivateKey(privateKey)
      : createPrivateKey({ key: Buffer.from(privateKey, "base64"), type: "pkcs8", format: "der" })
    const rsaPublicKey = publicKey.startsWith("-----BEGIN")
      ? createPublicKey(publicKey)
      : createPublicKey({ key: Buffer.from(publicKey, "base64"), type: "spki", format: "der" })
    if (rsaPrivateKey.asymmetricKeyType !== "rsa" || rsaPublicKey.asymmetricKeyType !== "rsa") return null
    return {
      appId,
      sellerId,
      privateKey: rsaPrivateKey,
      publicKey: rsaPublicKey,
      notifyUrl,
      gateway: process.env.ALIPAY_SANDBOX === "false" ? PROD_GATEWAY : SANDBOX_GATEWAY,
    }
  } catch {
    return null
  }
}

export function isAlipayEnabled() {
  return getAlipayConfig() !== null
}

export function requireAlipay() {
  const config = getAlipayConfig()
  if (!config) throw new AppError("PAYMENT_UNAVAILABLE")
  return config
}

function canonicalize(fields: Map<string, string>): string {
  return [...fields.keys()].sort().map((key) => `${key}=${fields.get(key)}`).join("&")
}

function signedParams(
  config: AlipayConfig,
  method: "alipay.trade.page.pay" | "alipay.trade.query",
  content: Record<string, string>,
): URLSearchParams {
  const fields = new Map(Object.entries({
    app_id: config.appId,
    method,
    charset: "utf-8",
    format: "JSON",
    sign_type: "RSA2",
    timestamp: chinaTime.format(new Date()),
    version: "1.0",
    biz_content: JSON.stringify(content),
  }))
  if (method === "alipay.trade.page.pay") fields.set("notify_url", config.notifyUrl)
  const signature = sign(ALGORITHM, Buffer.from(canonicalize(fields)), config.privateKey)
  fields.set("sign", signature.toString("base64"))
  return new URLSearchParams([...fields])
}

export function alipayPaymentUrl(
  config: AlipayConfig,
  order: { outTradeNo: string; amountCny: number },
  embedded = false,
): string {
  const content = {
    out_trade_no: order.outTradeNo,
    product_code: "FAST_INSTANT_TRADE_PAY",
    goods_type: "0",
    total_amount: order.amountCny.toFixed(2),
    subject: RECHARGE_COPY.title,
    ...(embedded ? { qr_pay_mode: "4", qrcode_width: "240" } : {}),
  }
  const url = new URL(config.gateway)
  url.search = signedParams(config, "alipay.trade.page.pay", content).toString()
  return url.href
}

function matchesSignature(config: AlipayConfig, payload: string, signature: string): boolean {
  return /^[a-zA-Z0-9+/]+={0,2}$/.test(signature) &&
    verify(ALGORITHM, Buffer.from(payload), config.publicKey, Buffer.from(signature, "base64"))
}

const gatewayTradeSchema = z.object({
  out_trade_no: z.string(),
  total_amount: z.union([z.string(), z.number()]),
  trade_status: z.enum(["WAIT_BUYER_PAY", "TRADE_CLOSED", "TRADE_SUCCESS", "TRADE_FINISHED"]),
})

export function verifyAlipayNotify(config: AlipayConfig, body: string) {
  if (Buffer.byteLength(body) > 16 * 1024) throw new AppError("INVALID_PARAM")
  const fields = new Map<string, string>()
  for (const [key, value] of new URLSearchParams(body)) {
    if (fields.has(key)) throw new AppError("INVALID_PARAM")
    fields.set(key, value)
  }
  const signature = fields.get("sign")
  const signatureType = fields.get("sign_type")
  if (!signature || (signatureType && signatureType !== "RSA2")) throw new AppError("FORBIDDEN")
  fields.delete("sign")
  if (!matchesSignature(config, canonicalize(fields), signature)) {
    // 支付宝通知兼容包含或省略签名类型的两种验签格式。
    fields.delete("sign_type")
    if (!matchesSignature(config, canonicalize(fields), signature)) throw new AppError("FORBIDDEN")
  }
  if (
    fields.get("notify_type") !== "trade_status_sync" ||
    fields.get("app_id") !== config.appId ||
    fields.get("seller_id") !== config.sellerId ||
    !fields.get("trade_no")
  ) throw new AppError("FORBIDDEN")
  const trade = gatewayTradeSchema.safeParse(Object.fromEntries(fields))
  if (!trade.success) throw new AppError("INVALID_PARAM")
  return trade.data
}

const queryBodySchema = z.object({
  code: z.string(),
  sub_code: z.string().optional(),
  seller_id: z.string().optional(),
  trade_no: z.string().optional(),
}).passthrough()

export async function queryAlipayTrade(config: AlipayConfig, outTradeNo: string) {
  try {
    const response = await fetch(config.gateway, {
      method: "POST",
      headers: { Accept: "application/json" },
      body: signedParams(config, "alipay.trade.query", { out_trade_no: outTradeNo }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw new Error("Invalid gateway HTTP status")
    const text = await response.text()
    // 支付宝对原始响应对象签名，不能重新序列化后再验签。
    const envelope = /^\s*\{\s*"alipay_trade_query_response"\s*:\s*(\{[\s\S]*\})\s*,\s*"sign"\s*:\s*"([A-Za-z0-9+/=]+)"\s*\}\s*$/.exec(text)
    if (!envelope || !matchesSignature(config, envelope[1]!, envelope[2]!)) {
      throw new Error("Invalid gateway signature")
    }
    const result = queryBodySchema.parse(JSON.parse(envelope[1]!))
    if (result.code === "40004" && result.sub_code === "ACQ.TRADE_NOT_EXIST") return null
    if (result.code !== "10000" || (result.seller_id && result.seller_id !== config.sellerId)) {
      throw new Error("Invalid gateway trade")
    }
    const trade = gatewayTradeSchema.parse(result)
    if (trade.out_trade_no !== outTradeNo) throw new Error("Invalid gateway order number")
    if ((trade.trade_status === "TRADE_SUCCESS" || trade.trade_status === "TRADE_FINISHED") && !result.trade_no) {
      throw new Error("Missing gateway trade number")
    }
    return trade
  } catch {
    throw new AppError("UPSTREAM_ERROR", RECHARGE_COPY.providerError)
  }
}
