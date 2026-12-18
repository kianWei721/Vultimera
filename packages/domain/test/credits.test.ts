import { describe, expect, it } from "vitest"
import {
  availableBalance,
  checkLedger,
  creditPoints,
  refund,
  reserve,
  settle,
  toPointLedgerDTO,
} from "../src/credits"

describe("credits 积分三段式（纯领域逻辑）", () => {
  it("预扣 → 结算 / 退款完整流转且账本恒等", () => {
    const start = { balance: 0n, frozen: 0n }
    const topped = creditPoints(start, 100, "recharge", "order:1")
    expect(topped.account).toEqual({ balance: 100n, frozen: 0n })
    expect(availableBalance(topped.account)).toBe(100n)

    const reserved1 = reserve(topped.account, 20)
    expect(reserved1).toEqual({ balance: 100n, frozen: 20n })
    expect(availableBalance(reserved1)).toBe(80n)

    const settled1 = settle(reserved1, 20, "task-1")
    expect(settled1.account).toEqual({ balance: 80n, frozen: 0n })
    expect(settled1.ledger).toEqual({
      kind: "consume",
      delta: -20n,
      balanceAfter: 80n,
      idemKey: "consume:task-1",
    })

    const reserved2 = reserve(settled1.account, 16)
    const refunded2 = refund(reserved2, 16, "task-2")
    expect(refunded2.account).toEqual({ balance: 80n, frozen: 0n })
    expect(refunded2.ledger).toEqual({
      kind: "refund",
      delta: 0n,
      balanceAfter: 80n,
      idemKey: "refund:task-2",
    })

    expect(checkLedger(refunded2.account.balance, [topped.ledger, settled1.ledger, refunded2.ledger])).toBe(true)
  })

  it("非法负数 / 小数 / 余额不足全部拒绝", () => {
    expect(() => reserve({ balance: 50n, frozen: 40n }, 20)).toThrow("INSUFFICIENT_POINTS")
    expect(() => reserve({ balance: 50n, frozen: 0n }, -5)).toThrow("INVALID_PARAM")
    expect(() => reserve({ balance: 50n, frozen: 0n }, 1.5)).toThrow("INVALID_PARAM")
    expect(() => creditPoints({ balance: 0n, frozen: 0n }, 0, "recharge", "k")).toThrow("INVALID_PARAM")
    expect(() => settle({ balance: 10n, frozen: 5n }, 10)).toThrow("INTERNAL")
    expect(() => refund({ balance: 10n, frozen: 5n }, 10, "t")).toThrow("INTERNAL")
  })

  it("toPointLedgerDTO 按前端契约映射 kind 与 direction", () => {
    const now = new Date("2026-11-24T10:00:00Z")
    expect(
      toPointLedgerDTO({
        id: 1n,
        kind: "consume",
        delta: -16n,
        balanceAfter: 84n,
        refType: "task",
        refId: "t1",
        memo: "settle",
        createdAt: now,
      }),
    ).toMatchObject({ kind: "spend", direction: "out", delta: -16, points: 16, balanceAfter: 84 })

    expect(
      toPointLedgerDTO({
        id: 2n,
        kind: "refund",
        delta: 0n,
        balanceAfter: 84n,
        refType: "task",
        refId: "t2",
        memo: "NO_ROUTE",
        createdAt: now,
      }),
    ).toMatchObject({ kind: "refund", direction: "in", delta: 0, points: 0, balanceAfter: 84 })
  })
})
