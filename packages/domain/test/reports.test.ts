import { describe, expect, it } from "vitest"
import { AppError } from "@moto/shared"
import { buildBusinessReport, parseReportDateRange } from "../src/reports"

describe("T25 经营报表三表聚合与流水对账", () => {
  it("营收/成本/毛利、分销、租户复购率与对账误差为 0", () => {
    const report = buildBusinessReport({
      fromLabel: "2026-11-01",
      toLabel: "2026-11-30",
      marginDaily: [
        {
          day: "2026-11-24",
          providerId: "ark",
          modelId: "doubao-seedream-4-0",
          images: 10,
          costCny: 3.0,
          revenueCny: 16.0,
          grossProfitCny: 13.0,
          marginPct: 81.25,
          avgLatencyMs: 2400,
        },
      ],
      distributorDaily: [
        {
          day: "2026-11-24",
          distributorId: "d1",
          distributorCode: "DIST-1",
          displayName: "Dist1",
          level: 1,
          orders: 2,
          basePoints: 2000,
          commissionPts: 300,
          settledPts: 150,
          frozenPts: 150,
        },
      ],
      tenantRanking: [
        { tenantId: "t1", tenantName: "Clinic A", consumedPoints: 500, rechargeCny: 300, paidOrders: 2 },
        { tenantId: "t2", tenantName: "Clinic B", consumedPoints: 200, rechargeCny: 100, paidOrders: 1 },
      ],
      rawControlTotals: {
        revenueCny: 16.0,
        costCny: 3.0,
        commissionPts: 300,
        rechargeCny: 400,
      },
    })

    expect(report.kpis.overallMarginPct).toBe(81.25)
    expect(report.kpis.repeatRatePct).toBe(50)
    expect(report.reconciliation.totalDiff).toBe(0)
    expect(report.reconciliation.balanced).toBe(true)
  })

  it("日期范围校验拒绝非法或起止倒置日期", () => {
    expect(parseReportDateRange("2026-11-01", "2026-11-30").fromLabel).toBe("2026-11-01")
    expect(() => parseReportDateRange("2026-13-01", null)).toThrow(AppError)
    expect(() => parseReportDateRange("2026-11-30", "2026-11-01")).toThrow(AppError)
  })
})
