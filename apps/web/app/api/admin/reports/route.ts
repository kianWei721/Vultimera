import { NextRequest, NextResponse } from "next/server"
import { TENANT_MESSAGE } from "@moto/shared"
import { buildBusinessReport, parseReportDateRange } from "@moto/domain"
import { loadAdminBusinessReports } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireAdminSession } from "@/lib/session"
import { buildXlsxWorkbook } from "@/lib/xlsx-builder"

/**
 * GET /api/admin/reports[?from=YYYY-MM-DD&to=YYYY-MM-DD&format=json|xlsx]（T25）
 * 直接从 v_margin_daily / v_distributor_daily 与底层订单流水对账（误差 0），支持原生 .xlsx 导出。
 */
export async function GET(req: NextRequest) {
  try {
    const rawFrom = req.nextUrl.searchParams.get("from")
    const rawTo = req.nextUrl.searchParams.get("to")
    const format = (req.nextUrl.searchParams.get("format") ?? "json").trim().toLowerCase()
    if (format !== "json" && format !== "xlsx") {
      return fail("INVALID_PARAM", TENANT_MESSAGE.invalidExportFormat)
    }
    const range = parseReportDateRange(rawFrom, rawTo)

    await requireAdminSession()

    const raw = await loadAdminBusinessReports({ from: range.from, to: range.to })
    const report = buildBusinessReport({
      fromLabel: range.fromLabel,
      toLabel: range.toLabel,
      marginDaily: raw.marginDaily,
      distributorDaily: raw.distributorDaily,
      tenantRanking: raw.tenantRanking,
      rawControlTotals: raw.rawControlTotals,
    })

    if (format === "xlsx") {
      const workbook = buildXlsxWorkbook([
        {
          name: "MarginDaily",
          rows: [
            ["Day", "Provider", "Model", "Images", "RevenueCNY", "CostCNY", "GrossProfitCNY", "MarginPct", "AvgLatencyMs"],
            ...report.marginDaily.map((r) => [
              r.day,
              r.providerId,
              r.modelId,
              r.images,
              r.revenueCny,
              r.costCny,
              r.grossProfitCny,
              r.marginPct,
              r.avgLatencyMs,
            ]),
            [
              "TOTAL",
              "",
              "",
              report.kpis.totalImages,
              report.kpis.totalRevenueCny,
              report.kpis.totalCostCny,
              report.kpis.totalGrossProfitCny,
              report.kpis.overallMarginPct,
              0,
            ],
          ],
        },
        {
          name: "DistributionDaily",
          rows: [
            ["Day", "DistributorCode", "Name", "Level", "Orders", "BasePoints", "CommissionPts", "SettledPts", "FrozenPts"],
            ...report.distributorDaily.map((d) => [
              d.day,
              d.distributorCode,
              d.displayName,
              d.level,
              d.orders,
              d.basePoints,
              d.commissionPts,
              d.settledPts,
              d.frozenPts,
            ]),
          ],
        },
        {
          name: "TenantRanking",
          rows: [
            ["TenantId", "TenantName", "ConsumedPoints", "RechargeCNY", "PaidOrders"],
            ...report.tenantRanking.map((t) => [
              t.tenantId,
              t.tenantName,
              t.consumedPoints,
              t.rechargeCny,
              t.paidOrders,
            ]),
            ["RECONCILE_DIFF", "", report.reconciliation.commissionDiffPts, report.reconciliation.rechargeDiffCny, report.reconciliation.totalDiff],
          ],
        },
      ])

      return new NextResponse(Buffer.from(workbook), {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": 'attachment; filename="motoidea-business-reports.xlsx"',
          "Cache-Control": "no-store",
        },
      })
    }

    return ok({ report }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return handleError(e)
  }
}
