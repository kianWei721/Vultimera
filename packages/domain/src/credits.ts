/**
 * 积分三段式：预扣 → 结算 / 退款 + 账本对账（T07）。
 *
 * 铁律：
 *   1. 提交时只动 frozen，不动 balance
 *   2. 成功时 frozen -= x，balance -= x，写一条 delta=-x 的流水
 *   3. 失败时 frozen -= x，balance 不变，写一条 delta=0 的 refund 流水
 *   4. 任何操作都要 idem_key，重复回调不能重复扣
 *   5. 任意时刻 SUM(ledger.delta) === balance
 */

export type LedgerKind = "recharge" | "consume" | "refund" | "grant" | "commission" | "adjust"

export interface LedgerRow {
  kind: LedgerKind
  delta: bigint
  balanceAfter: bigint
  idemKey?: string
}

export interface Account {
  balance: bigint
  frozen: bigint
}

export interface PointLedgerDTO {
  id: string
  kind: "recharge" | "spend" | "refund" | "welcome" | "adjust"
  direction: "in" | "out"
  delta: number
  points: number
  balanceAfter: number
  refType: string | null
  refId: string | null
  memo: string | null
  createdAt: string
}

function assertNonNegativeInt(points: number): bigint {
  if (!Number.isInteger(points) || points < 0) {
    throw new Error("INVALID_PARAM")
  }
  return BigInt(points)
}

export function availableBalance(acc: Account): bigint {
  return acc.balance > acc.frozen ? acc.balance - acc.frozen : 0n
}

export function reserve(acc: Account, points: number): Account {
  const p = assertNonNegativeInt(points)
  if (acc.balance - acc.frozen < p) {
    throw new Error("INSUFFICIENT_POINTS")
  }
  return { ...acc, frozen: acc.frozen + p }
}

export function settle(
  acc: Account,
  points: number,
  taskId?: string,
): { account: Account; ledger: LedgerRow } {
  const p = assertNonNegativeInt(points)
  if (acc.frozen < p || acc.balance < p) throw new Error("INTERNAL")
  const nextBalance = acc.balance - p
  return {
    account: { balance: nextBalance, frozen: acc.frozen - p },
    ledger: {
      kind: "consume",
      delta: -p,
      balanceAfter: nextBalance,
      ...(taskId ? { idemKey: `consume:${taskId}` } : {}),
    },
  }
}

export function refund(acc: Account, points: number, taskId: string): { account: Account; ledger: LedgerRow } {
  const p = assertNonNegativeInt(points)
  if (acc.frozen < p) throw new Error("INTERNAL")
  return {
    account: { ...acc, frozen: acc.frozen - p },
    // 余额不变，但要留痕，便于对账
    ledger: { kind: "refund", delta: 0n, balanceAfter: acc.balance, idemKey: `refund:${taskId}` },
  }
}

export function creditPoints(
  acc: Account,
  points: number,
  kind: "recharge" | "grant" | "commission" | "adjust",
  idemKey: string,
): { account: Account; ledger: LedgerRow } {
  const p = assertNonNegativeInt(points)
  if (p === 0n) throw new Error("INVALID_PARAM")
  const nextBalance = acc.balance + p
  return {
    account: { balance: nextBalance, frozen: acc.frozen },
    ledger: { kind, delta: p, balanceAfter: nextBalance, idemKey },
  }
}

/** 账本自检：SUM(delta) 必须等于 balance */
export function checkLedger(balance: bigint, rows: LedgerRow[]): boolean {
  return rows.reduce((sum, r) => sum + r.delta, 0n) === balance
}

/** 数据库账本行转换为前端流水 DTO */
export function toPointLedgerDTO(row: {
  id: bigint
  kind: string
  delta: bigint
  balanceAfter: bigint
  refType: string | null
  refId: string | null
  memo: string | null
  createdAt: Date
}): PointLedgerDTO {
  const deltaNum = Number(row.delta)
  let kind: PointLedgerDTO["kind"] = "adjust"
  if (row.kind === "recharge") kind = "recharge"
  else if (row.kind === "consume") kind = "spend"
  else if (row.kind === "refund") kind = "refund"
  else if (row.kind === "grant") kind = "welcome"

  const direction: "in" | "out" =
    kind === "spend" ? "out" : kind === "refund" ? "in" : deltaNum < 0 ? "out" : "in"

  return {
    id: row.id.toString(),
    kind,
    direction,
    delta: deltaNum,
    points: Math.abs(deltaNum),
    balanceAfter: Number(row.balanceAfter),
    refType: row.refType,
    refId: row.refId,
    memo: row.memo,
    createdAt: row.createdAt.toISOString(),
  }
}
