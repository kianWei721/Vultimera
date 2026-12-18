import { RECHARGE_PLANS } from "@moto/shared"

export function findRechargePlan(amountCny: number) {
  return RECHARGE_PLANS.find((plan) => plan.amountCny === amountCny)
}

/** 支付宝商户单号最多 64 字符。签名验证成功后可由单号恢复租户上下文。 */
export function rechargeTradeNo(tenantId: string, orderId: string): string {
  return (tenantId + orderId).replaceAll("-", "").toLowerCase()
}

/** 微信 Native 商户单号使用订单 UUID 的 32 位十六进制表示。 */
export function wechatTradeNo(orderId: string): string {
  return orderId.replaceAll("-", "").toLowerCase()
}

export function parseRechargeTradeNo(value: string): { tenantId: string; orderId: string } | null {
  if (value.length !== 64 || !/^[0-9a-f]+$/.test(value)) return null
  const uuid = (hex: string) =>
    [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-")
  return { tenantId: uuid(value.slice(0, 32)), orderId: uuid(value.slice(32)) }
}

/** 用分比较回调与订单金额，拒绝浮点舍入和非金额表示。 */
export function paymentAmountMatches(amount: unknown, orderAmountCny: number): boolean {
  if (typeof amount !== "string" && typeof amount !== "number") return false
  const parts = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(String(amount))
  if (!parts) return false
  return Number(parts[1]) * 100 + Number((parts[2] ?? "").padEnd(2, "0")) === orderAmountCny * 100
}

/** 微信上游金额已经是分，必须与订单换算后的整数分完全一致。 */
export function paymentCentsMatch(total: unknown, amountCny: number): boolean {
  const expectedCents = amountCny * 100
  return typeof total === "number" && Number.isSafeInteger(total) &&
    Number.isSafeInteger(expectedCents) && expectedCents > 0 && total === expectedCents
}

/** 微信未支付、支付中及未知状态都保持本地待支付。 */
export function wechatRechargeStatus(tradeState: string): "paid" | "closed" | null {
  if (tradeState === "SUCCESS") return "paid"
  if (tradeState === "CLOSED" || tradeState === "REVOKED" || tradeState === "PAYERROR") return "closed"
  return null
}
