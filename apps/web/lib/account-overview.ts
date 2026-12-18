import { getAccountOverviewRecord, listGrantedWorkflowIds } from "@moto/db"
import { toPointLedgerDTO } from "@moto/domain"
import { AppError, DEFAULT_IMAGE_POINTS, DEFAULT_VIDEO_POINTS, POINTS_PER_CNY, type RechargeOrderDTO } from "@moto/shared"
import { isAlipayEnabled } from "./alipay"
import { isWechatEnabled } from "./wechat-pay"

export function toRechargeOrderDTO(order: Omit<RechargeOrderDTO, "paidAt" | "createdAt"> & {
  paidAt: Date | null
  createdAt: Date
}): RechargeOrderDTO {
  return {
    id: order.id,
    amountCny: order.amountCny,
    points: order.points,
    bonusPoints: order.bonusPoints,
    provider: order.provider,
    status: order.status,
    outTradeNo: order.outTradeNo,
    paidAt: order.paidAt?.toISOString() ?? null,
    createdAt: order.createdAt.toISOString(),
  }
}

export async function loadAccountOverview(tenantId: string, userId: string) {
  const [record, grantedWorkflowIds] = await Promise.all([
    getAccountOverviewRecord(tenantId, userId),
    listGrantedWorkflowIds({ tenantId, userId }),
  ])
  if (!record) throw new AppError("UNAUTHENTICATED")

  const pointLedgers = record.ledgers.map(toPointLedgerDTO)
  return {
    user: {
      id: record.user.id,
      email: record.user.email,
      phone: record.user.phone,
      nickname: record.user.nickname,
      role: record.user.role,
      status: record.user.status,
      pointsBalance: record.availablePoints,
      pointsFrozen: Number(record.frozen),
      totalRechargeCny: record.totalRechargeCny,
      membershipPlanId: record.user.membershipPlanId,
      membershipExpiresAt: null,
      permanentPlatformAccess: record.user.permanentAccess,
      permanentPlatformAccessGrantedAt: null,
      permanentPlatformAccessReason: null,
      hasPurchasedAccessCard: record.user.accessCardPurchased,
      workflowUnlockCards: grantedWorkflowIds.length,
      pinnedAutomationWorkflowIds: [],
      personalReferenceAssets: [],
      createdAt: record.user.createdAt.toISOString(),
      lastLoginAt: record.user.lastLoginAt?.toISOString() ?? null,
    },
    pointsBalance: record.availablePoints,
    pricing: {
      pointsPerCny: POINTS_PER_CNY,
      imagePricePoints: DEFAULT_IMAGE_POINTS,
      videoPricePoints: DEFAULT_VIDEO_POINTS,
    },
    payment: {
      alipayEnabled: isAlipayEnabled(),
      wechatEnabled: isWechatEnabled(),
    },
    pointLedgers,
    ledger: pointLedgers,
    rechargeOrders: record.rechargeOrders.map(toRechargeOrderDTO),
  }
}
