"use client"

import { useState } from "react"
import { REPORTS_UI_COPY } from "@moto/shared"
import type { BusinessReportPayload } from "@moto/domain"

type TabId = "margin" | "distribution" | "tenants"

export function ReportsDashboard({ initialReport }: { initialReport: BusinessReportPayload }) {
  const [tab, setTab] = useState<TabId>("margin")
  const { kpis, reconciliation, marginDaily, distributorDaily, tenantRanking } = initialReport

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-white">{REPORTS_UI_COPY.pageTitle}</h1>
          <p className="mt-1 text-sm text-white/60">{REPORTS_UI_COPY.pageSubtitle}</p>
        </div>
        <a
          href="/api/admin/reports?format=xlsx"
          className="rounded-xl border border-[#66a7ea]/45 bg-[#66a7ea]/15 px-4 py-2 text-xs font-medium text-[#d5ebff] hover:bg-[#66a7ea]/25"
        >
          {REPORTS_UI_COPY.exportExcelButton}
        </a>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <div className="rounded-2xl border border-white/10 bg-[#0d121b] p-4">
          <div className="text-xs text-white/55">{REPORTS_UI_COPY.kpiRevenue}</div>
          <div className="mt-2 text-xl font-semibold text-white">{kpis.totalRevenueCny.toFixed(2)}</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-[#0d121b] p-4">
          <div className="text-xs text-white/55">{REPORTS_UI_COPY.kpiCost}</div>
          <div className="mt-2 text-xl font-semibold text-white">{kpis.totalCostCny.toFixed(2)}</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-[#0d121b] p-4">
          <div className="text-xs text-white/55">{REPORTS_UI_COPY.kpiProfit}</div>
          <div className="mt-2 text-xl font-semibold text-emerald-300">
            {kpis.totalGrossProfitCny.toFixed(2)}
          </div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-[#0d121b] p-4">
          <div className="text-xs text-white/55">{REPORTS_UI_COPY.kpiMarginPct}</div>
          <div className="mt-2 text-xl font-semibold text-[#bfe0ff]">{kpis.overallMarginPct}%</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-[#0d121b] p-4">
          <div className="text-xs text-white/55">{REPORTS_UI_COPY.kpiRepeatRate}</div>
          <div className="mt-2 text-xl font-semibold text-white">{kpis.repeatRatePct}%</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-[#0d121b] p-4">
          <div className="text-xs text-white/55">{REPORTS_UI_COPY.kpiReconcileDiff}</div>
          <div
            className={`mt-2 text-xl font-semibold ${
              reconciliation.balanced ? "text-emerald-300" : "text-rose-300"
            }`}
          >
            {reconciliation.totalDiff}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            ["margin", REPORTS_UI_COPY.tabMargin],
            ["distribution", REPORTS_UI_COPY.tabDistribution],
            ["tenants", REPORTS_UI_COPY.tabTenants],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={
              tab === id
                ? "rounded-full border border-[#66a7ea]/45 bg-[#66a7ea]/15 px-4 py-1.5 text-xs font-medium text-[#d5ebff]"
                : "rounded-full border border-white/10 bg-white/5 px-4 py-1.5 text-xs text-white/65 hover:text-white"
            }
          >
            {label}
          </button>
        ))}
      </div>

      <div className="overflow-x-auto rounded-2xl border border-white/10 bg-[#0d121b] p-5">
        {tab === "margin" && (
          <table className="w-full min-w-[780px] text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 text-white/55">
                <th className="pb-3 pr-4 font-medium">{REPORTS_UI_COPY.colDay}</th>
                <th className="pb-3 pr-4 font-medium">{REPORTS_UI_COPY.colProvider}</th>
                <th className="pb-3 pr-4 font-medium">{REPORTS_UI_COPY.colImages}</th>
                <th className="pb-3 pr-4 font-medium">{REPORTS_UI_COPY.colRevenue}</th>
                <th className="pb-3 pr-4 font-medium">{REPORTS_UI_COPY.colCost}</th>
                <th className="pb-3 pr-4 font-medium">{REPORTS_UI_COPY.colProfit}</th>
                <th className="pb-3 pr-4 font-medium">{REPORTS_UI_COPY.colMargin}</th>
                <th className="pb-3 font-medium">{REPORTS_UI_COPY.colLatency}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {marginDaily.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-white/45">
                    {REPORTS_UI_COPY.emptyRows}
                  </td>
                </tr>
              ) : (
                marginDaily.map((r, idx) => (
                  <tr key={`${r.day}-${r.providerId}-${r.modelId}-${idx}`} className="text-white/85">
                    <td className="py-2.5 pr-4 font-mono">{r.day}</td>
                    <td className="py-2.5 pr-4">
                      {r.providerId} / {r.modelId}
                    </td>
                    <td className="py-2.5 pr-4">{r.images}</td>
                    <td className="py-2.5 pr-4">{r.revenueCny.toFixed(2)}</td>
                    <td className="py-2.5 pr-4">{r.costCny.toFixed(4)}</td>
                    <td className="py-2.5 pr-4 text-emerald-300">{r.grossProfitCny.toFixed(2)}</td>
                    <td className="py-2.5 pr-4">{r.marginPct}%</td>
                    <td className="py-2.5">{r.avgLatencyMs}ms</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {tab === "distribution" && (
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 text-white/55">
                <th className="pb-3 pr-4 font-medium">{REPORTS_UI_COPY.colDay}</th>
                <th className="pb-3 pr-4 font-medium">{REPORTS_UI_COPY.colDistributor}</th>
                <th className="pb-3 pr-4 font-medium">{REPORTS_UI_COPY.colOrders}</th>
                <th className="pb-3 font-medium">{REPORTS_UI_COPY.colCommission}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {distributorDaily.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-white/45">
                    {REPORTS_UI_COPY.emptyRows}
                  </td>
                </tr>
              ) : (
                distributorDaily.map((d, idx) => (
                  <tr key={`${d.day}-${d.distributorId}-${d.level}-${idx}`} className="text-white/85">
                    <td className="py-2.5 pr-4 font-mono">{d.day}</td>
                    <td className="py-2.5 pr-4">
                      {d.displayName} (L{d.level} · {d.distributorCode})
                    </td>
                    <td className="py-2.5 pr-4">{d.orders}</td>
                    <td className="py-2.5">
                      {d.commissionPts} ({d.settledPts} / {d.frozenPts})
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {tab === "tenants" && (
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 text-white/55">
                <th className="pb-3 pr-4 font-medium">{REPORTS_UI_COPY.colTenant}</th>
                <th className="pb-3 pr-4 font-medium">{REPORTS_UI_COPY.colConsumed}</th>
                <th className="pb-3 pr-4 font-medium">{REPORTS_UI_COPY.colRecharge}</th>
                <th className="pb-3 font-medium">{REPORTS_UI_COPY.colActiveOrders}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {tenantRanking.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-white/45">
                    {REPORTS_UI_COPY.emptyRows}
                  </td>
                </tr>
              ) : (
                tenantRanking.map((t) => (
                  <tr key={t.tenantId} className="text-white/85">
                    <td className="py-2.5 pr-4 font-medium text-white">{t.tenantName}</td>
                    <td className="py-2.5 pr-4">{t.consumedPoints}</td>
                    <td className="py-2.5 pr-4">{t.rechargeCny}</td>
                    <td className="py-2.5">{t.paidOrders}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
