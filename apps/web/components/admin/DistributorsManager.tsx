"use client"

import { useState } from "react"
import { ADMIN_MESSAGE, DISTRIBUTION_UI_COPY } from "@moto/shared"
import type { DistributorWithStatsRecord } from "@moto/db"

interface DistributorItem extends DistributorWithStatsRecord {
  shortLink: string
}

function statusLabel(status: string): string {
  if (status === "active") return DISTRIBUTION_UI_COPY.statusActive
  if (status === "rejected") return DISTRIBUTION_UI_COPY.statusRejected
  if (status === "suspended") return DISTRIBUTION_UI_COPY.statusSuspended
  return DISTRIBUTION_UI_COPY.statusPending
}

export function DistributorsManager({ initialItems }: { initialItems: DistributorItem[] }) {
  const [items, setItems] = useState<DistributorItem[]>(initialItems)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [settling, setSettling] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function refresh() {
    const res = await fetch("/api/distributors", { cache: "no-store" })
    if (res.ok) {
      const data = (await res.json()) as { distributors: DistributorItem[] }
      setItems(data.distributors)
    }
  }

  async function handleReview(id: string, status: "active" | "rejected" | "suspended") {
    setBusyId(id)
    setNotice(null)
    setError(null)
    try {
      const res = await fetch(`/api/distributors/${id}/review`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setError(data.error ?? ADMIN_MESSAGE.saveFailed)
        return
      }
      setNotice(DISTRIBUTION_UI_COPY.updatedNotice)
      await refresh()
    } finally {
      setBusyId(null)
    }
  }

  async function handleSettleMature() {
    setSettling(true)
    setNotice(null)
    setError(null)
    try {
      const res = await fetch("/api/distributors/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "settle" }),
      })
      if (!res.ok) {
        setError(ADMIN_MESSAGE.saveFailed)
        return
      }
      setNotice(DISTRIBUTION_UI_COPY.updatedNotice)
      await refresh()
    } finally {
      setSettling(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-white">{DISTRIBUTION_UI_COPY.pageTitle}</h1>
          <p className="mt-1 text-sm text-white/60">{DISTRIBUTION_UI_COPY.pageSubtitle}</p>
        </div>
        <button
          type="button"
          disabled={settling}
          onClick={() => void handleSettleMature()}
          className="rounded-xl border border-[#66a7ea]/45 bg-[#66a7ea]/15 px-4 py-2 text-xs font-medium text-[#d5ebff] hover:bg-[#66a7ea]/25 disabled:opacity-50"
        >
          {settling ? DISTRIBUTION_UI_COPY.settlingAction : DISTRIBUTION_UI_COPY.settleMatureAction}
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          {notice}
        </div>
      )}

      <div className="overflow-x-auto rounded-2xl border border-white/10 bg-[#0d121b] p-5">
        <table className="w-full min-w-[780px] text-left text-xs">
          <thead>
            <tr className="border-b border-white/10 text-white/55">
              <th className="pb-3 pr-4 font-medium">{DISTRIBUTION_UI_COPY.colDistributor}</th>
              <th className="pb-3 pr-4 font-medium">{DISTRIBUTION_UI_COPY.colLevel}</th>
              <th className="pb-3 pr-4 font-medium">{DISTRIBUTION_UI_COPY.colStatus}</th>
              <th className="pb-3 pr-4 font-medium">{DISTRIBUTION_UI_COPY.colStats}</th>
              <th className="pb-3 font-medium">{DISTRIBUTION_UI_COPY.colActions}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {items.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-6 text-center text-white/45">
                  {DISTRIBUTION_UI_COPY.emptyDistributors}
                </td>
              </tr>
            ) : (
              items.map((d) => {
                const busy = busyId === d.id
                return (
                  <tr key={d.id} className="text-white/85">
                    <td className="py-3 pr-4">
                      <div className="font-medium text-white">{d.displayName}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-[#bfe0ff]">
                        {d.code} · {DISTRIBUTION_UI_COPY.shortLinkLabel}: {d.shortLink}
                      </div>
                    </td>
                    <td className="py-3 pr-4">
                      L{d.level} · {Math.round(d.rate * 100)}%
                    </td>
                    <td className="py-3 pr-4">{statusLabel(d.status)}</td>
                    <td className="py-3 pr-4 text-white/75">
                      <div>
                        {d.boundBuyers} {DISTRIBUTION_UI_COPY.buyersSuffix}
                      </div>
                      <div className="mt-0.5 text-[11px] text-white/55">
                        {DISTRIBUTION_UI_COPY.frozenPrefix} {d.frozenPts} /{" "}
                        {DISTRIBUTION_UI_COPY.settledPrefix} {d.settledPts} /{" "}
                        {DISTRIBUTION_UI_COPY.canceledPrefix} {d.canceledPts}
                      </div>
                    </td>
                    <td className="py-3">
                      <div className="flex items-center gap-2">
                        {d.status !== "active" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleReview(d.id, "active")}
                            className="rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-xs text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                          >
                            {DISTRIBUTION_UI_COPY.approveAction}
                          </button>
                        )}
                        {d.status === "pending" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleReview(d.id, "rejected")}
                            className="rounded-lg border border-rose-500/35 bg-rose-500/15 px-3 py-1.5 text-xs text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                          >
                            {DISTRIBUTION_UI_COPY.rejectAction}
                          </button>
                        )}
                        {d.status === "active" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleReview(d.id, "suspended")}
                            className="rounded-lg border border-amber-500/35 bg-amber-500/15 px-3 py-1.5 text-xs text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                          >
                            {DISTRIBUTION_UI_COPY.suspendAction}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
