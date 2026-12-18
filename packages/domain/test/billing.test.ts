import { describe, expect, it } from "vitest"
import { AppError } from "@moto/shared"
import {
  buildTenantMonthlyStatement,
  parseBillingMonth,
  renderMonthlyStatementCsv,
} from "../src/billing"

describe("T19 tenant monthly billing & ledger reconciliation", () => {
  it("严格按 UTC 月初 00:00:00.000Z 半开区间切账", () => {
    const oct = parseBillingMonth("2026-10")
    const nov = parseBillingMonth("2026-11")
    expect(oct.start.toISOString()).toBe("2026-10-01T00:00:00.000Z")
    expect(oct.end.toISOString()).toBe("2026-11-01T00:00:00.000Z")
    expect(nov.start.toISOString()).toBe("2026-11-01T00:00:00.000Z")
    expect(nov.end.toISOString()).toBe("2026-12-01T00:00:00.000Z")

    expect(() => parseBillingMonth("2026-13")).toThrow(AppError)
    expect(() => parseBillingMonth("invalid")).toThrow(AppError)

    const entries = [
      {
        id: "1",
        userId: "u1",
        kind: "recharge",
        delta: 1000,
        balanceAfter: 1000,
        refType: "order",
        refId: "o1",
        memo: "oct end",
        createdAt: new Date("2026-10-31T23:59:59.999Z"),
      },
      {
        id: "2",
        userId: "u1",
        kind: "consume",
        delta: -20,
        balanceAfter: 980,
        refType: "task",
        refId: "t1",
        memo: "nov exact midnight",
        createdAt: new Date("2026-11-01T00:00:00.000Z"),
      },
      {
        id: "3",
        userId: "u2",
        kind: "consume",
        delta: -30,
        balanceAfter: 950,
        refType: "task",
        refId: "t2",
        memo: "nov mid",
        createdAt: new Date("2026-11-15T12:00:00.000Z"),
      },
      {
        id: "4",
        userId: "u2",
        kind: "consume",
        delta: -16,
        balanceAfter: 934,
        refType: "task",
        refId: "t3",
        memo: "dec exact midnight",
        createdAt: new Date("2026-12-01T00:00:00.000Z"),
      },
    ]

    const octBill = buildTenantMonthlyStatement({
      tenantId: "t1",
      tenantName: "Clinic A",
      period: oct,
      openingBalance: 0,
      currentBalance: 934,
      currentFrozen: 0,
      members: [
        { userId: "u1", displayName: "Alice", role: "tenant_owner", department: "总院", pointQuota: null },
        { userId: "u2", displayName: "Bob", role: "designer", department: "设计部", pointQuota: 200 },
      ],
      ledgerEntries: entries,
    })
    expect(octBill.entries.map((e) => e.id)).toEqual(["1"])
    expect(octBill.totals.netDelta).toBe(1000)
    expect(octBill.pool.closingBalance).toBe(1000)
    expect(octBill.reconciliation).toEqual({
      ledgerMonthlyNetDelta: 1000,
      byKindNetDelta: 1000,
      byMemberNetDelta: 1000,
      diff: 0,
      balanced: true,
    })

    const novBill = buildTenantMonthlyStatement({
      tenantId: "t1",
      tenantName: "Clinic A",
      period: nov,
      openingBalance: 1000,
      currentBalance: 934,
      currentFrozen: 0,
      members: [
        { userId: "u1", displayName: "Alice", role: "tenant_owner", department: "总院", pointQuota: null },
        { userId: "u2", displayName: "Bob", role: "designer", department: "设计部", pointQuota: 200 },
      ],
      ledgerEntries: entries,
    })
    expect(novBill.entries.map((e) => e.id)).toEqual(["2", "3"])
    expect(novBill.totals.consumedPoints).toBe(50)
    expect(novBill.totals.consumedCny).toBe(5)
    expect(novBill.totals.netDelta).toBe(-50)
    expect(novBill.pool.openingBalance).toBe(1000)
    expect(novBill.pool.closingBalance).toBe(950)
    expect(novBill.reconciliation.diff).toBe(0)
    expect(novBill.reconciliation.balanced).toBe(true)

    const csv = renderMonthlyStatementCsv(novBill)
    expect(csv.startsWith("\uFEFF")).toBe(true)
    expect(csv).toContain("SUMMARY,2026-11,Clinic A,reconciled,-50,950,diff,0")
  })
})
