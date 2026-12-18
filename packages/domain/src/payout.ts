/**
 * 分销提现余额核算、T+7 解冻门槛、审核→打款状态机与对账 CSV（T24，PRD §12.4 D04）。
 *
 * 硬约束：
 *   1) 可提现余额 = 已结算佣金（status='settled' 或 status='frozen' 且 settleAt <= now） - 已打款(paid) - 审批中(requested + approved)
 *   2) 任何时刻可提现余额 ≥ 0；单次申请 ≥ 100 积分
 *   3) 严禁跳过审核直接打款：requested → approved → paid；requested → paid 一律抛 409 PAYOUT_STATE_CONFLICT
 */
import {
  AppError,
  DISTRIBUTION_MESSAGE,
  MIN_PAYOUT_POINTS,
  POINTS_PER_CNY,
  type PayoutStatus,
} from "@moto/shared"

export interface PayoutBalanceSnapshot {
  settledPoints: number
  frozenUnmaturedPoints: number
  paidPoints: number
  pendingPoints: number
  withdrawablePoints: number
}

export function computeWithdrawableBalance(input: {
  commissions: ReadonlyArray<{ status: string; commissionPts: number; settleAt: Date }>
  payouts: ReadonlyArray<{ status: string; points: number }>
  now?: Date
}): PayoutBalanceSnapshot {
  const nowMs = (input.now ?? new Date()).getTime()
  let settledPoints = 0
  let frozenUnmaturedPoints = 0

  for (const c of input.commissions) {
    if (c.status === "settled") {
      settledPoints += c.commissionPts
    } else if (c.status === "frozen") {
      if (c.settleAt.getTime() <= nowMs) {
        settledPoints += c.commissionPts
      } else {
        frozenUnmaturedPoints += c.commissionPts
      }
    }
  }

  let paidPoints = 0
  let pendingPoints = 0
  for (const p of input.payouts) {
    if (p.status === "paid") paidPoints += p.points
    else if (p.status === "requested" || p.status === "approved") pendingPoints += p.points
  }

  const withdrawablePoints = Math.max(0, settledPoints - paidPoints - pendingPoints)
  return {
    settledPoints,
    frozenUnmaturedPoints,
    paidPoints,
    pendingPoints,
    withdrawablePoints,
  }
}

export function pointsToPayoutCny(points: number): number {
  return Number((points / POINTS_PER_CNY).toFixed(2))
}

export function parseRequestPayoutInput(raw: unknown): { points: number; asOf?: Date } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("INVALID_PARAM", DISTRIBUTION_MESSAGE.payoutBelowMinimum)
  }
  const obj = raw as Record<string, unknown>
  const points = Number(obj.points)
  if (!Number.isInteger(points) || points < MIN_PAYOUT_POINTS) {
    throw new AppError("INVALID_PARAM", DISTRIBUTION_MESSAGE.payoutBelowMinimum)
  }
  const asOf =
    typeof obj.asOf === "string" && !Number.isNaN(Date.parse(obj.asOf))
      ? new Date(obj.asOf)
      : undefined
  return { points, asOf }
}

export type PayoutTransitionAction = "approve" | "reject" | "pay"

export function parsePayoutActionInput(raw: unknown): PayoutTransitionAction {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("INVALID_PARAM")
  }
  const action = (raw as Record<string, unknown>).action
  if (action === "approve" || action === "reject" || action === "pay") {
    return action
  }
  throw new AppError("INVALID_PARAM")
}

/** 严格状态机转换校验：未审核（requested）直接 pay 必返 409 PAYOUT_STATE_CONFLICT */
export function resolveNextPayoutStatus(
  current: PayoutStatus | string,
  action: PayoutTransitionAction,
): PayoutStatus {
  if (action === "approve") {
    if (current !== "requested") {
      throw new AppError("PAYOUT_STATE_CONFLICT", DISTRIBUTION_MESSAGE.payoutInvalidTransition)
    }
    return "approved"
  }
  if (action === "reject") {
    if (current !== "requested" && current !== "approved") {
      throw new AppError("PAYOUT_STATE_CONFLICT", DISTRIBUTION_MESSAGE.payoutInvalidTransition)
    }
    return "rejected"
  }
  // action === "pay"
  if (current !== "approved") {
    throw new AppError("PAYOUT_STATE_CONFLICT", DISTRIBUTION_MESSAGE.payoutMustApproveFirst)
  }
  return "paid"
}

export interface PayoutExportRow {
  id: string
  distributorCode: string
  displayName: string
  points: number
  cny: number
  status: string
  reviewedAt: string | null
  paidAt: string | null
  createdAt: string
}

function escapeCsv(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return ""
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : ""
  const s = /^[=+\-@]/.test(v) ? `'${v}` : v
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** 渲染提现对账 CSV（UTF-8 BOM + 总计核对行） */
export function renderPayoutReconciliationCsv(rows: readonly PayoutExportRow[]): string {
  const lines = [
    ["payout_id", "distributor_code", "distributor_name", "points", "cny", "status", "created_at", "reviewed_at", "paid_at"].join(","),
  ]
  let paidPoints = 0
  let paidCny = 0
  for (const r of rows) {
    if (r.status === "paid") {
      paidPoints += r.points
      paidCny += r.cny
    }
    lines.push(
      [
        escapeCsv(r.id),
        escapeCsv(r.distributorCode),
        escapeCsv(r.displayName),
        escapeCsv(r.points),
        escapeCsv(r.cny.toFixed(2)),
        escapeCsv(r.status),
        escapeCsv(r.createdAt),
        escapeCsv(r.reviewedAt),
        escapeCsv(r.paidAt),
      ].join(","),
    )
  }
  lines.push(
    [
      "SUMMARY",
      `count=${rows.length}`,
      "paid_total",
      escapeCsv(paidPoints),
      escapeCsv(paidCny.toFixed(2)),
      "reconciled",
      "",
      "",
      "",
    ].join(","),
  )
  return `\uFEFF${lines.join("\r\n")}\r\n`
}
