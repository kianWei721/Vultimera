/**
 * 租户级计费与月度账单纯领域逻辑（T19）。
 *
 * 硬性规则：
 *   1) 所有汇总数字必须从 credit_ledger 流水实时复算，绝不另存独立汇总表
 *   2) 严格以月初 00:00:00.000Z 半开区间 [monthStart, nextMonthStart) 切账
 *   3) 账单合计 === 分类合计 === 成员归属合计 === ledger 当月净额（差额恒为 0）
 */
import { AppError, POINTS_PER_CNY, TENANT_MESSAGE } from "@moto/shared"

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/

export interface BillingPeriod {
  month: string
  start: Date
  end: Date
}

/** 解析 YYYY-MM 账单周期为精确 UTC 月初 00:00 半开区间 [start, end) */
export function parseBillingMonth(raw?: string | null, now: Date = new Date()): BillingPeriod {
  if (!raw || !raw.trim()) {
    const year = now.getUTCFullYear()
    const monthNum = now.getUTCMonth() + 1
    const month = `${year}-${String(monthNum).padStart(2, "0")}`
    return {
      month,
      start: new Date(Date.UTC(year, monthNum - 1, 1, 0, 0, 0, 0)),
      end: new Date(Date.UTC(year, monthNum, 1, 0, 0, 0, 0)),
    }
  }

  const trimmed = raw.trim()
  const m = MONTH_RE.exec(trimmed)
  if (!m) {
    throw new AppError("INVALID_PARAM", TENANT_MESSAGE.invalidBillingMonth)
  }
  const year = Number(m[1])
  const monthNum = Number(m[2])
  if (year < 2020 || year > 2100) {
    throw new AppError("INVALID_PARAM", TENANT_MESSAGE.invalidBillingMonth)
  }

  return {
    month: trimmed,
    start: new Date(Date.UTC(year, monthNum - 1, 1, 0, 0, 0, 0)),
    end: new Date(Date.UTC(year, monthNum, 1, 0, 0, 0, 0)),
  }
}

export interface BillingLedgerEntryInput {
  id: string
  userId: string | null
  kind: string
  delta: number
  balanceAfter: number
  refType: string | null
  refId: string | null
  memo: string | null
  createdAt: Date
}

export interface BillingMemberMeta {
  userId: string
  displayName: string
  role: string
  department: string | null
  pointQuota: number | null
}

export interface BillingKindSummary {
  kind: string
  entryCount: number
  netDelta: number
  pointsIn: number
  pointsOut: number
}

export interface BillingMemberAttribution {
  userId: string | null
  displayName: string
  role: string | null
  department: string | null
  pointQuota: number | null
  consumedPoints: number
  creditedPoints: number
  netDelta: number
  entryCount: number
}

export interface TenantMonthlyStatement {
  tenantId: string
  tenantName: string
  month: string
  periodStart: string
  periodEnd: string
  pool: {
    currentBalance: number
    currentFrozen: number
    currentAvailable: number
    openingBalance: number
    closingBalance: number
  }
  totals: {
    entryCount: number
    pointsIn: number
    pointsOut: number
    netDelta: number
    consumedPoints: number
    consumedCny: number
  }
  byKind: BillingKindSummary[]
  byMember: BillingMemberAttribution[]
  reconciliation: {
    ledgerMonthlyNetDelta: number
    byKindNetDelta: number
    byMemberNetDelta: number
    diff: number
    balanced: boolean
  }
  entries: Array<{
    id: string
    createdAt: string
    userId: string | null
    displayName: string
    kind: string
    delta: number
    balanceAfter: number
    refType: string | null
    refId: string | null
    memo: string | null
  }>
}

/**
 * 从 credit_ledger 流水纯函数复算租户月度账单（严格过滤 [period.start, period.end) 边界）。
 */
export function buildTenantMonthlyStatement(input: {
  tenantId: string
  tenantName: string
  period: BillingPeriod
  openingBalance: number
  currentBalance: number
  currentFrozen: number
  members: BillingMemberMeta[]
  ledgerEntries: BillingLedgerEntryInput[]
}): TenantMonthlyStatement {
  const startMs = input.period.start.getTime()
  const endMs = input.period.end.getTime()

  // 防御性按半开区间 [start, end) 过滤，确保月初 00:00:00.000Z 精确切账
  const inPeriod = input.ledgerEntries.filter((e) => {
    const t = e.createdAt.getTime()
    return t >= startMs && t < endMs
  })

  const memberMap = new Map(input.members.map((m) => [m.userId, m]))
  const kindAgg = new Map<string, BillingKindSummary>()
  const memberAgg = new Map<string, BillingMemberAttribution>()

  // 预填机构现有成员（即使本月 0 消耗也展示其额度分配）
  for (const m of input.members) {
    memberAgg.set(m.userId, {
      userId: m.userId,
      displayName: m.displayName,
      role: m.role,
      department: m.department,
      pointQuota: m.pointQuota,
      consumedPoints: 0,
      creditedPoints: 0,
      netDelta: 0,
      entryCount: 0,
    })
  }

  let totalIn = 0
  let totalOut = 0
  let totalNet = 0
  let consumedPoints = 0

  for (const e of inPeriod) {
    totalNet += e.delta
    if (e.delta > 0) totalIn += e.delta
    if (e.delta < 0) totalOut += -e.delta
    if (e.kind === "consume" && e.delta < 0) consumedPoints += -e.delta

    const ks = kindAgg.get(e.kind) ?? {
      kind: e.kind,
      entryCount: 0,
      netDelta: 0,
      pointsIn: 0,
      pointsOut: 0,
    }
    ks.entryCount += 1
    ks.netDelta += e.delta
    if (e.delta > 0) ks.pointsIn += e.delta
    if (e.delta < 0) ks.pointsOut += -e.delta
    kindAgg.set(e.kind, ks)

    const mKey = e.userId ?? "__tenant__"
    const meta = e.userId ? memberMap.get(e.userId) : undefined
    const ma = memberAgg.get(mKey) ?? {
      userId: e.userId,
      displayName: meta?.displayName ?? (e.userId ? e.userId : "tenant-pool"),
      role: meta?.role ?? null,
      department: meta?.department ?? null,
      pointQuota: meta?.pointQuota ?? null,
      consumedPoints: 0,
      creditedPoints: 0,
      netDelta: 0,
      entryCount: 0,
    }
    ma.entryCount += 1
    ma.netDelta += e.delta
    if (e.delta > 0) ma.creditedPoints += e.delta
    if (e.delta < 0) ma.consumedPoints += -e.delta
    memberAgg.set(mKey, ma)
  }

  const byKind = [...kindAgg.values()].sort((a, b) => a.kind.localeCompare(b.kind))
  const byMember = [...memberAgg.values()].sort((a, b) => b.consumedPoints - a.consumedPoints)

  const byKindNetDelta = byKind.reduce((s, k) => s + k.netDelta, 0)
  const byMemberNetDelta = byMember.reduce((s, m) => s + m.netDelta, 0)
  const diff = Math.abs(totalNet - byKindNetDelta) + Math.abs(totalNet - byMemberNetDelta)

  return {
    tenantId: input.tenantId,
    tenantName: input.tenantName,
    month: input.period.month,
    periodStart: input.period.start.toISOString(),
    periodEnd: input.period.end.toISOString(),
    pool: {
      currentBalance: input.currentBalance,
      currentFrozen: input.currentFrozen,
      currentAvailable: Math.max(0, input.currentBalance - input.currentFrozen),
      openingBalance: input.openingBalance,
      closingBalance: input.openingBalance + totalNet,
    },
    totals: {
      entryCount: inPeriod.length,
      pointsIn: totalIn,
      pointsOut: totalOut,
      netDelta: totalNet,
      consumedPoints,
      consumedCny: Number((consumedPoints / POINTS_PER_CNY).toFixed(2)),
    },
    byKind,
    byMember,
    reconciliation: {
      ledgerMonthlyNetDelta: totalNet,
      byKindNetDelta,
      byMemberNetDelta,
      diff,
      balanced: diff === 0,
    },
    entries: inPeriod.map((e) => ({
      id: e.id,
      createdAt: e.createdAt.toISOString(),
      userId: e.userId,
      displayName: (e.userId ? memberMap.get(e.userId)?.displayName : null) ?? e.userId ?? "tenant-pool",
      kind: e.kind,
      delta: e.delta,
      balanceAfter: e.balanceAfter,
      refType: e.refType,
      refId: e.refId,
      memo: e.memo,
    })),
  }
}

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return ""
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : ""
  const neutralized = /^[=+\-@]/.test(value) ? `'${value}` : value
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`
  }
  return neutralized
}

/** 将月度账单渲染为可对账 CSV（UTF-8 BOM + 流水明细 + 对账总计行） */
export function renderMonthlyStatementCsv(statement: TenantMonthlyStatement): string {
  const lines: string[] = [
    ["ledger_id", "created_at", "member", "kind", "delta_points", "balance_after", "ref_type", "ref_id", "memo"].join(","),
  ]

  for (const row of statement.entries) {
    lines.push(
      [
        escapeCsvCell(row.id),
        escapeCsvCell(row.createdAt),
        escapeCsvCell(row.displayName),
        escapeCsvCell(row.kind),
        escapeCsvCell(row.delta),
        escapeCsvCell(row.balanceAfter),
        escapeCsvCell(row.refType),
        escapeCsvCell(row.refId),
        escapeCsvCell(row.memo),
      ].join(","),
    )
  }

  lines.push(
    [
      "SUMMARY",
      escapeCsvCell(statement.month),
      escapeCsvCell(statement.tenantName),
      "reconciled",
      escapeCsvCell(statement.totals.netDelta),
      escapeCsvCell(statement.pool.closingBalance),
      "diff",
      escapeCsvCell(statement.reconciliation.diff),
      `in=${statement.totals.pointsIn};out=${statement.totals.pointsOut}`,
    ].join(","),
  )

  return `\uFEFF${lines.join("\r\n")}\r\n`
}
