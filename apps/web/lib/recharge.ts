import { randomUUID } from "node:crypto"
import {
  applyRechargeStatus,
  auditWechatPaymentRejection,
  createRechargeOrder,
  getOwnedRechargeOrder,
  getPaymentRechargeOrder,
  getWechatPaymentRechargeOrder,
  listRechargeOrders,
} from "@moto/db"
import { findRechargePlan, hasGenerateAccess, parseRechargeTradeNo, paymentAmountMatches, paymentCentsMatch, rechargeTradeNo, wechatRechargeStatus, wechatTradeNo } from "@moto/domain"
import { AppError, RECHARGE_COPY } from "@moto/shared"
import { loadAccountOverview, toRechargeOrderDTO } from "./account-overview"
import { alipayPaymentUrl, queryAlipayTrade, requireAlipay, verifyAlipayNotify } from "./alipay"
import type { AuthenticatedSession } from "./session"
import { createWechatNativeOrder, queryWechatTrade, requireWechat, verifyWechatNotify } from "./wechat-pay"

function orderOwner(session: AuthenticatedSession) {
  return { tenantId: session.tenantId, userId: session.user.id }
}

export function canRecharge(session: AuthenticatedSession) {
  return session.user.tenantRole !== "viewer" && hasGenerateAccess(session.access)
}

export function checkRechargeOrigin(req: Request) {
  const origin = req.headers.get("origin")
  if (!origin) return
  const url = new URL(req.url)
  const host = req.headers.get("host")
  if (host) url.host = host
  if (origin !== url.origin) throw new AppError("FORBIDDEN")
}

export async function currentRechargeOrders(session: AuthenticatedSession) {
  const orders = await listRechargeOrders(orderOwner(session))
  return orders.map(toRechargeOrderDTO)
}

export async function startRecharge(
  session: AuthenticatedSession,
  plan: NonNullable<ReturnType<typeof findRechargePlan>>,
  provider: "alipay" | "wechat",
) {
  const id = randomUUID()
  const input = { ...orderOwner(session), ...plan, id, provider }
  if (provider === "wechat") {
    const config = requireWechat()
    const order = await createRechargeOrder({ ...input, outTradeNo: wechatTradeNo(id) })
    const codeUrl = await createWechatNativeOrder(config, order)
    return { order: toRechargeOrderDTO(order), codeUrl }
  }
  const alipay = requireAlipay()
  const order = await createRechargeOrder({ ...input, outTradeNo: rechargeTradeNo(session.tenantId, id) })
  return {
    order: toRechargeOrderDTO(order),
    paymentUrl: alipayPaymentUrl(alipay, order),
    qrCodeUrl: alipayPaymentUrl(alipay, order, true),
  }
}

async function ownedRechargeOrder(session: AuthenticatedSession, id: string) {
  const order = await getOwnedRechargeOrder(orderOwner(session), id)
  if (!order || (order.provider !== "alipay" && order.provider !== "wechat")) throw new AppError("NOT_FOUND")
  return order
}

export async function rechargeCheckoutUrl(session: AuthenticatedSession, id: string) {
  const order = await ownedRechargeOrder(session, id)
  if (order.provider !== "alipay") throw new AppError("NOT_FOUND")
  if (order.status !== "pending") throw new AppError("PAYMENT_UNAVAILABLE")
  return alipayPaymentUrl(requireAlipay(), order)
}

function paymentStatus(tradeStatus: string) {
  if (tradeStatus === "TRADE_SUCCESS" || tradeStatus === "TRADE_FINISHED") return "paid"
  if (tradeStatus === "TRADE_CLOSED") return "closed"
  return null
}

type OwnedRechargeOrder = Awaited<ReturnType<typeof ownedRechargeOrder>>

function applyVerifiedTrade(order: OwnedRechargeOrder, tradeStatus: string) {
  const status = paymentStatus(tradeStatus)
  if (!status) return Promise.resolve(order)
  const { tenantId, id, outTradeNo, amountCny } = order
  return applyRechargeStatus({ tenantId, id, outTradeNo, amountCny, status, provider: "alipay" })
}

async function syncAlipayOrder(session: AuthenticatedSession, order: OwnedRechargeOrder) {
  const trade = await queryAlipayTrade(requireAlipay(), order.outTradeNo)
  if (trade && !paymentAmountMatches(trade.total_amount, order.amountCny)) {
    throw new AppError("UPSTREAM_ERROR", RECHARGE_COPY.providerError)
  }
  return trade && trade.trade_status !== "WAIT_BUYER_PAY"
    ? applyVerifiedTrade(order, trade.trade_status)
    : ownedRechargeOrder(session, order.id)
}

async function syncWechatOrder(session: AuthenticatedSession, order: OwnedRechargeOrder) {
  const { tenantId, id, outTradeNo, amountCny } = order
  const trade = await queryWechatTrade(requireWechat({ existingOrder: true }), outTradeNo)
  const status = wechatRechargeStatus(trade.trade_state)
  if (!status) return ownedRechargeOrder(session, id)
  if (status === "paid" && !paymentCentsMatch(trade.amount?.total, amountCny)) {
    throw new AppError("UPSTREAM_ERROR", RECHARGE_COPY.wechatProviderError)
  }
  return applyRechargeStatus({ tenantId, id, outTradeNo, amountCny, provider: "wechat", status })
}

export async function syncRechargeOrder(session: AuthenticatedSession, id: string) {
  let order = await ownedRechargeOrder(session, id)
  if (order.status === "pending") {
    order = order.provider === "wechat" ? await syncWechatOrder(session, order) : await syncAlipayOrder(session, order)
  }
  const overview = await loadAccountOverview(session.tenantId, session.user.id)
  return {
    order: overview.rechargeOrders.find((item) => item.id === id) ?? toRechargeOrderDTO(order),
    overview,
  }
}

export async function processAlipayNotify(body: string) {
  const trade = verifyAlipayNotify(requireAlipay(), body)
  const ref = parseRechargeTradeNo(trade.out_trade_no)
  if (!ref) throw new AppError("INVALID_PARAM")
  const order = await getPaymentRechargeOrder({ tenantId: ref.tenantId, id: ref.orderId, outTradeNo: trade.out_trade_no })
  if (!order || !paymentAmountMatches(trade.total_amount, order.amountCny)) throw new AppError("FORBIDDEN")
  await applyVerifiedTrade(order, trade.trade_status)
}

// 限制未验签流量写入审计的速率，验签通过后的业务拒绝逐笔记录。
const invalidSignatureAuditWindow = { expiresAt: 0, count: 0 }

async function auditWechatRejection(input: Parameters<typeof auditWechatPaymentRejection>[0]) {
  if (input.reason === "signature_or_timestamp") {
    const now = Date.now()
    if (now >= invalidSignatureAuditWindow.expiresAt) {
      invalidSignatureAuditWindow.expiresAt = now + 60_000
      invalidSignatureAuditWindow.count = 0
    }
    if (invalidSignatureAuditWindow.count >= 20) return
    invalidSignatureAuditWindow.count++
  }
  try {
    await auditWechatPaymentRejection(input)
  } catch {
    console.error("[wechat-notify] 微信充值拒绝审计写入失败")
  }
}

export async function processWechatNotify(headers: Headers, body: Buffer) {
  const config = requireWechat({ existingOrder: true })
  let trade: ReturnType<typeof verifyWechatNotify>
  try {
    trade = verifyWechatNotify(config, headers, body)
  } catch (error) {
    if (error instanceof AppError && (error.code === "UNAUTHENTICATED" || error.code === "FORBIDDEN")) {
      await auditWechatRejection({ reason: error.code === "UNAUTHENTICATED" ? "signature_or_timestamp" : "merchant" })
    }
    throw error
  }

  const order = await getWechatPaymentRechargeOrder(trade.out_trade_no)
  if (!order) {
    await auditWechatRejection({ reason: "unknown_order" })
    throw new AppError("FORBIDDEN")
  }
  const { tenantId, id, outTradeNo, amountCny } = order
  if (!paymentCentsMatch(trade.amount.total, amountCny)) {
    await auditWechatRejection({
      reason: "amount",
      order: { tenantId, id, expectedCents: amountCny * 100, receivedCents: trade.amount.total },
    })
    throw new AppError("FORBIDDEN")
  }
  await applyRechargeStatus({ tenantId, id, outTradeNo, amountCny, provider: "wechat", status: "paid" })
}
