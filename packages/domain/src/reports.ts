/**
 * 经营报表（营收/成本/毛利、分销佣金、租户排行与复购留存）纯领域复算与对账逻辑（T25）。
 */
import { AppError, DISTRIBUTION_MESSAGE } from "@moto/shared"

const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

export interface MarginDailyRow {
  day: string
  providerId: string
  modelId: string
  images: number
  costCny: number
  revenueCny: number
  grossProfitCny: number
  marginPct: number
  avgLatencyMs: number
}

export interface DistributorDailyRow {
  day: string
  distributorId: string
  distributorCode: string
  displayName: string
  level: number
  orders: number
  basePoints: number
  commissionPts: number
  settledPts: number
  frozenPts: number
}

export interface TenantRankingRow {
  tenantId: string
  tenantName: string
  consumedPoints: number
  rechargeCny: number
  paidOrders: number
}

export interface BusinessReportPayload {
  period: { from: string | null; to: string | null }
  kpis: {
    totalImages: number
    totalRevenueCny: number
    totalCostCny: number
    totalGrossProfitCny: number
    overallMarginPct: number
    totalCommissionPts: number
    totalSettledCommissionPts: number
    totalFrozenCommissionPts: number
    payingTenants: number
    repeatPayingTenants: number
    repeatRatePct: number
  }
  reconciliation: {
    marginRevenueDiffCny: number
    marginCostDiffCny: number
    commissionDiffPts: number
    rechargeDiffCny: number
    totalDiff: number
    balanced: boolean
  }
  marginDaily: MarginDailyRow[]
  distributorDaily: DistributorDailyRow[]
  tenantRanking: TenantRankingRow[]
}

export function parseReportDateRange(
  rawFrom?: string | null,
  rawTo?: string | null,
): { from: Date | null; to: Date | null; fromLabel: string | null; toLabel: string | null } {
  const fromStr = rawFrom?.trim() || null
  const toStr = rawTo?.trim() || null

  let from: Date | null = null
  let to: Date | null = null

  if (fromStr) {
    if (!DATE_RE.test(fromStr)) throw new AppError("INVALID_PARAM", DISTRIBUTION_MESSAGE.invalidDateRange)
    from = new Date(`${fromStr}T00:00:00.000Z`)
    if (Number.isNaN(from.getTime())) throw new AppError("INVALID_PARAM", DISTRIBUTION_MESSAGE.invalidDateRange)
  }
  if (toStr) {
    if (!DATE_RE.test(toStr)) throw new AppError("INVALID_PARAM", DISTRIBUTION_MESSAGE.invalidDateRange)
    // 闭区间结束日转下一天 00:00:00Z 作为半开上界
    const d = new Date(`${toStr}T00:00:00.000Z`)
    if (Number.isNaN(d.getTime())) throw new AppError("INVALID_PARAM", DISTRIBUTION_MESSAGE.invalidDateRange)
    to = new Date(d.getTime() + 86_400_000)
  }
  if (from && to && from.getTime() >= to.getTime()) {
    throw new AppError("INVALID_PARAM", DISTRIBUTION_MESSAGE.invalidDateRange)
  }

  return { from, to, fromLabel: fromStr, toLabel: toStr }
}

function round2(n: number): number {
  return Number(n.toFixed(2))
}

function round4(n: number): number {
  return Number(n.toFixed(4))
}

/** 聚合三张报表并与原始流水汇总做硬对账（误差 0 才算 balanced） */
export function buildBusinessReport(input: {
  fromLabel: string | null
  toLabel: string | null
  marginDaily: MarginDailyRow[]
  distributorDaily: DistributorDailyRow[]
  tenantRanking: TenantRankingRow[]
  rawControlTotals: {
    revenueCny: number
    costCny: number
    commissionPts: number
    rechargeCny: number
  }
}): BusinessReportPayload {
  let totalImages = 0
  let totalRevenueCny = 0
  let totalCostCny = 0
  let totalGrossProfitCny = 0

  for (const r of input.marginDaily) {
    totalImages += r.images
    totalRevenueCny += r.revenueCny
    totalCostCny += r.costCny
    totalGrossProfitCny += r.grossProfitCny
  }

  totalRevenueCny = round4(totalRevenueCny)
  totalCostCny = round4(totalCostCny)
  totalGrossProfitCny = round4(totalGrossProfitCny)

  const overallMarginPct =
    totalRevenueCny > 0 ? round2((totalGrossProfitCny / totalRevenueCny) * 100) : 0

  let totalCommissionPts = 0
  let totalSettledCommissionPts = 0
  let totalFrozenCommissionPts = 0
  for (const d of input.distributorDaily) {
    totalCommissionPts += d.commissionPts
    totalSettledCommissionPts += d.settledPts
    totalFrozenCommissionPts += d.frozenPts
  }

  const payingTenants = input.tenantRanking.filter((t) => t.paidOrders > 0).length
  const repeatPayingTenants = input.tenantRanking.filter((t) => t.paidOrders >= 2).length
  const repeatRatePct =
    payingTenants > 0 ? round2((repeatPayingTenants / payingTenants) * 100) : 0
  const tenantRechargeSum = round2(input.tenantRanking.reduce((s, t) => s + t.rechargeCny, 0))

  const marginRevenueDiffCny = round4(Math.abs(totalRevenueCny - input.rawControlTotals.revenueCny))
  const marginCostDiffCny = round4(Math.abs(totalCostCny - input.rawControlTotals.costCny))
  const commissionDiffPts = Math.abs(totalCommissionPts - input.rawControlTotals.commissionPts)
  const rechargeDiffCny = round2(Math.abs(tenantRechargeSum - input.rawControlTotals.rechargeCny))
  const totalDiff = round4(marginRevenueDiffCny + marginCostDiffCny + commissionDiffPts + rechargeDiffCny)

  return {
    period: { from: input.fromLabel, to: input.toLabel },
    kpis: {
      totalImages,
      totalRevenueCny: round2(totalRevenueCny),
      totalCostCny: round2(totalCostCny),
      totalGrossProfitCny: round2(totalGrossProfitCny),
      overallMarginPct,
      totalCommissionPts,
      totalSettledCommissionPts,
      totalFrozenCommissionPts,
      payingTenants,
      repeatPayingTenants,
      repeatRatePct,
    },
    reconciliation: {
      marginRevenueDiffCny,
      marginCostDiffCny,
      commissionDiffPts,
      rechargeDiffCny,
      totalDiff,
      balanced: totalDiff === 0,
    },
    marginDaily: input.marginDaily,
    distributorDaily: input.distributorDaily,
    tenantRanking: input.tenantRanking,
  }
}
