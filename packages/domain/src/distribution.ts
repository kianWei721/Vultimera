/**
 * 三级分销、30 天归因、T+7 冻结与反作弊拦截纯领域逻辑（T23，PRD §8.3 / §12.4）。
 *
 * 严格对应合同验收用例 D01–D05：
 *   D01 自买自返 → commission_orders.status = "canceled", reason = "self_purchase"
 *   D02 同设备指纹 / 同支付指纹 → status = "canceled", reason = "same_device" | "same_payment"
 *   D03 归因超 30 天 → 无佣金
 *   D04 T+7 冻结（settleAt = orderedAt + settlementDays * 86400s），冻结期内不可提现
 *   D05 三级佣金（15% / 5% / 2%）合计与订单对账差额 === 0
 */
import {
  AppError,
  DISTRIBUTION_ATTRIBUTION_DAYS,
  DISTRIBUTION_MESSAGE,
  DISTRIBUTION_RATES,
  DISTRIBUTION_SETTLEMENT_DAYS,
  DISTRIBUTOR_STATUSES,
  type CommissionStatus,
  type DistributorStatus,
} from "@moto/shared"

const DAY_MS = 24 * 60 * 60 * 1000

export interface DistributorNode {
  id: string
  userId: string | null
  code: string
  level: number
  parentId: string | null
  status: string
  rate: number
  settlementDays: number
  deviceFp: string | null
  payFp: string | null
}

export interface AttributionBinding {
  distributorId: string
  buyerUserId: string
  boundAt: Date
  expiresAt: Date
}

export type CommissionCancelReason = "self_purchase" | "same_device" | "same_payment"

export interface ComputedCommissionItem {
  orderRef: string
  distributorId: string
  level: 1 | 2 | 3
  basePoints: number
  rate: number
  commissionPts: number
  status: CommissionStatus
  reason: CommissionCancelReason | null
  settleAt: Date
}

export interface ComputeCommissionInput {
  orderRef: string
  buyerUserId: string
  basePoints: number
  orderedAt: Date
  buyerDeviceFp?: string | null
  buyerPayFp?: string | null
  binding: AttributionBinding | null
  /** 以 id 索引的分销商节点（至少含直接归因分销商及其 2/3 级上级） */
  distributorsById: ReadonlyMap<string, DistributorNode>
  /** 若买方直接带入某分销商码（用于捕捉未入 binding 表的直系自买自返 D01） */
  directDistributorId?: string | null
}

export function computeAttributionExpiry(boundAt: Date): Date {
  return new Date(boundAt.getTime() + DISTRIBUTION_ATTRIBUTION_DAYS * DAY_MS)
}

/** 判定归因是否在 30 天有效窗口内（D03） */
export function isAttributionActive(binding: AttributionBinding | null, orderedAt: Date): boolean {
  if (!binding) return false
  const t = orderedAt.getTime()
  const maxAllowed = Math.min(
    binding.expiresAt.getTime(),
    binding.boundAt.getTime() + DISTRIBUTION_ATTRIBUTION_DAYS * DAY_MS,
  )
  return t >= binding.boundAt.getTime() && t <= maxAllowed
}

/** 计算三级分销佣金列表（含 D01/D02 反作弊拦截、D03 30 天归因与 T+7 冻结截止时间） */
export function computeThreeTierCommissions(
  input: ComputeCommissionInput,
): ComputedCommissionItem[] {
  if (!Number.isInteger(input.basePoints) || input.basePoints <= 0) return []

  let firstDistributorId: string | null = null
  if (input.binding) {
    if (!isAttributionActive(input.binding, input.orderedAt)) {
      return []
    }
    firstDistributorId = input.binding.distributorId
  } else if (input.directDistributorId) {
    firstDistributorId = input.directDistributorId
  } else {
    return []
  }

  const out: ComputedCommissionItem[] = []
  const visited = new Set<string>()
  let cursorId: string | null = firstDistributorId

  for (const tier of [1, 2, 3] as const) {
    if (!cursorId || visited.has(cursorId)) break
    visited.add(cursorId)

    const node = input.distributorsById.get(cursorId)
    if (!node) break
    cursorId = node.parentId

    if (node.status !== "active") continue

    const rate =
      tier === 1 && Number.isFinite(node.rate) && node.rate >= 0 && node.rate <= 0.5
        ? node.rate
        : DISTRIBUTION_RATES[tier]
    const commissionPts = Math.floor(input.basePoints * rate)
    const settleDays =
      Number.isInteger(node.settlementDays) && node.settlementDays >= 0
        ? node.settlementDays
        : DISTRIBUTION_SETTLEMENT_DAYS
    const settleAt = new Date(input.orderedAt.getTime() + settleDays * DAY_MS)

    let status: CommissionStatus = "frozen"
    let reason: CommissionCancelReason | null = null

    // D01 自买自返拦截
    if (node.userId && node.userId === input.buyerUserId) {
      status = "canceled"
      reason = "self_purchase"
    }
    // D02 同设备指纹拦截
    else if (
      node.deviceFp &&
      input.buyerDeviceFp &&
      node.deviceFp.trim() !== "" &&
      node.deviceFp.trim() === input.buyerDeviceFp.trim()
    ) {
      status = "canceled"
      reason = "same_device"
    }
    // 同支付指纹拦截
    else if (
      node.payFp &&
      input.buyerPayFp &&
      node.payFp.trim() !== "" &&
      node.payFp.trim() === input.buyerPayFp.trim()
    ) {
      status = "canceled"
      reason = "same_payment"
    }

    out.push({
      orderRef: input.orderRef,
      distributorId: node.id,
      level: tier,
      basePoints: input.basePoints,
      rate,
      commissionPts,
      status,
      reason,
      settleAt,
    })
  }

  return out
}

export interface CommissionReconciliation {
  totalActivePts: number
  expectedActivePts: number
  canceledPts: number
  byLevelPts: { 1: number; 2: number; 3: number }
  diff: number
  balanced: boolean
}

/** D05：校验三级佣金合计与逐单公式复算差额 === 0 */
export function reconcileCommissions(
  items: readonly ComputedCommissionItem[],
): CommissionReconciliation {
  const byLevelPts = { 1: 0, 2: 0, 3: 0 }
  let totalActivePts = 0
  let expectedActivePts = 0
  let canceledPts = 0

  for (const item of items) {
    if (item.status === "canceled") {
      canceledPts += item.commissionPts
      continue
    }
    totalActivePts += item.commissionPts
    expectedActivePts += Math.floor(item.basePoints * item.rate)
    byLevelPts[item.level] += item.commissionPts
  }

  const levelSum = byLevelPts[1] + byLevelPts[2] + byLevelPts[3]
  const diff = Math.abs(totalActivePts - expectedActivePts) + Math.abs(totalActivePts - levelSum)
  return {
    totalActivePts,
    expectedActivePts,
    canceledPts,
    byLevelPts,
    diff,
    balanced: diff === 0,
  }
}

export function buildDistributorShortLink(code: string): string {
  return `/register?ref=${encodeURIComponent(code)}`
}

export function parseDistributorApplyInput(raw: unknown): {
  parentCode: string | null
  deviceFp: string | null
  payFp: string | null
} {
  if (raw === null || raw === undefined) {
    return { parentCode: null, deviceFp: null, payFp: null }
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("INVALID_PARAM")
  }
  const obj = raw as Record<string, unknown>
  const parentCode =
    typeof obj.parentCode === "string" && obj.parentCode.trim()
      ? obj.parentCode.trim().toUpperCase()
      : null
  const deviceFp =
    typeof obj.deviceFp === "string" && obj.deviceFp.trim() ? obj.deviceFp.trim().slice(0, 128) : null
  const payFp =
    typeof obj.payFp === "string" && obj.payFp.trim() ? obj.payFp.trim().slice(0, 128) : null
  return { parentCode, deviceFp, payFp }
}

export function parseDistributorReviewInput(raw: unknown): {
  status: Exclude<DistributorStatus, "pending">
  rate?: number
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("INVALID_PARAM")
  }
  const obj = raw as Record<string, unknown>
  const status = typeof obj.status === "string" ? obj.status.trim() : ""
  if (
    !(DISTRIBUTOR_STATUSES as readonly string[]).includes(status) ||
    status === "pending"
  ) {
    throw new AppError("INVALID_PARAM", DISTRIBUTION_MESSAGE.invalidReviewStatus)
  }

  let rate: number | undefined
  if (obj.rate !== undefined) {
    const r = Number(obj.rate)
    if (!Number.isFinite(r) || r < 0 || r > 0.5) {
      throw new AppError("INVALID_PARAM", DISTRIBUTION_MESSAGE.invalidRate)
    }
    rate = Number(r.toFixed(4))
  }
  return { status: status as Exclude<DistributorStatus, "pending">, rate }
}

export function parseBindDistributorInput(raw: unknown): {
  code: string
  channel: string | null
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("INVALID_PARAM", DISTRIBUTION_MESSAGE.invalidDistributorCode)
  }
  const obj = raw as Record<string, unknown>
  const code = typeof obj.code === "string" ? obj.code.trim().toUpperCase() : ""
  if (!code || code.length < 4 || code.length > 64) {
    throw new AppError("INVALID_PARAM", DISTRIBUTION_MESSAGE.invalidDistributorCode)
  }
  const channel =
    typeof obj.channel === "string" && obj.channel.trim() ? obj.channel.trim().slice(0, 64) : null
  return { code, channel }
}
