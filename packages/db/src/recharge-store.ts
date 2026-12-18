import { withAppRoleNoTenant, withTenant } from "./client"
import { creditAccountBalanceInTx } from "./credit-store"

type RechargeOwner = { tenantId: string; userId: string }
type RechargeOrderKey = { tenantId: string; id: string; outTradeNo: string }

export function createRechargeOrder(
  input: RechargeOwner & {
    provider: "alipay" | "wechat"
    id: string
    outTradeNo: string
    amountCny: number
    points: number
    bonusPoints: number
  },
) {
  return withTenant(input.tenantId, (db) =>
    db.rechargeOrder.create({ data: input }),
  )
}

export function listRechargeOrders(owner: RechargeOwner) {
  return withTenant(owner.tenantId, (db) =>
    db.rechargeOrder.findMany({
      where: owner,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 20,
    }),
  )
}

export function getOwnedRechargeOrder(owner: RechargeOwner, id: string) {
  return withTenant(owner.tenantId, (db) =>
    db.rechargeOrder.findFirst({ where: { ...owner, id } }),
  )
}

export function getPaymentRechargeOrder(key: RechargeOrderKey) {
  return withTenant(key.tenantId, (db) =>
    db.rechargeOrder.findFirst({ where: { ...key, provider: "alipay" } }),
  )
}

/** 通知已验签且解密后，使用数据库的单号入口查到租户，再进入常规租户事务。 */
export async function getWechatPaymentRechargeOrder(outTradeNo: string) {
  const [{ tenantId }] = await withAppRoleNoTenant((db) =>
    db.$queryRaw<[{ tenantId: string | null }]>`SELECT public.wechat_recharge_tenant(${outTradeNo}) AS "tenantId"`,
  )
  if (!tenantId) return null
  return withTenant(tenantId, (db) =>
    db.rechargeOrder.findUnique({ where: { outTradeNo, tenantId, provider: "wechat" } }),
  )
}

export function auditWechatPaymentRejection(input: {
  reason: "signature_or_timestamp" | "merchant" | "unknown_order" | "amount"
  order?: { tenantId: string; id: string; expectedCents: number; receivedCents: number }
}) {
  // 验签失败或归属未知时，以公共审计上下文记拒绝原因，不采用回调提供的租户。
  const tenantId = input.order?.tenantId ?? "00000000-0000-0000-0000-000000000000"
  return withTenant(tenantId, (db) => db.auditLog.create({
    data: {
      tenantId,
      action: "payment.notify.rejected",
      target: input.order?.id,
      detail: input.order
        ? { provider: "wechat", reason: input.reason, expectedCents: input.order.expectedCents, receivedCents: input.order.receivedCents }
        : { provider: "wechat", reason: input.reason },
    },
  }))
}

export function applyRechargeStatus(input: RechargeOrderKey & {
  amountCny: number
  status: "paid" | "closed"
  provider: "alipay" | "wechat"
}) {
  return withTenant(input.tenantId, async (db) => {
    const { status, ...key } = input
    const where = key
    // 回调和主动查单竞争同一订单的待支付状态，只有获胜事务会入账。
    const changed = await db.rechargeOrder.updateMany({
      where: { ...where, status: "pending" },
      data: { status, ...(status === "paid" ? { paidAt: new Date() } : {}) },
    })
    const order = await db.rechargeOrder.findFirst({ where })
    if (!order) throw new Error("NOT_FOUND")
    if (changed.count && status === "paid") {
      await creditAccountBalanceInTx(db, {
        tenantId: order.tenantId,
        userId: order.userId,
        kind: "recharge",
        points: order.points,
        idemKey: `recharge:${order.id}`,
        refType: "recharge_order",
        refId: order.id,
      })
    }
    return order
  })
}
