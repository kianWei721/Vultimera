"use client"

import { useState } from "react"
import { ADMIN_MESSAGE, PAYOUT_UI_COPY } from "@moto/shared"
import type { PayoutItemRecord } from "@moto/db"

function payoutStatusLabel(status: string): string {
  if (status === "approved") return PAYOUT_UI_COPY.statusApproved
  if (status === "paid") return PAYOUT_UI_COPY.statusPaid
  if (status === "rejected") return PAYOUT_UI_COPY.statusRejected
  return PAYOUT_UI_COPY.statusRequested
}

export function PayoutsManager({ initialItems }: { initialItems: PayoutItemRecord[] }) {
  const [items, setItems] = useState<PayoutItemRecord[]>(initialItems)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function refresh() {
    const res = await fetch("/api/distributors/payouts", { cache: "no-store" })
    if (res.ok) {
      const data = (await res.json()) as { payouts: PayoutItemRecord[] }
      setItems(data.payouts)
    }
  }

  async function handleAction(id: string, action: "approve" | "reject" | "pay") {
    setBusyId(id)
    setNotice(null)
    setError(null)
    try {
      const res = await fetch(`/api/distributors/payouts/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setError(data.error ?? ADMIN_MESSAGE.saveFailed)
        return
      }
      setNotice(PAYOUT_UI_COPY.actionSuccess)
      await refresh()
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-white">{PAYOUT_UI_COPY.pageTitle}</h1>
          <p className="mt-1 text-sm text-white/60">{PAYOUT_UI_COPY.pageSubtitle}</p>
        </div>
        <a
          href="/api/distributors/payouts?format=csv"
          className="rounded-xl border border-[#66a7ea]/45 bg-[#66a7ea]/15 px-4 py-2 text-xs font-medium text-[#d5ebff] hover:bg-[#66a7ea]/25"
        >
          {PAYOUT_UI_COPY.exportCsvButton}
        </a>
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
        <table className="w-full min-w-[740px] text-left text-xs">
          <thead>
            <tr className="border-b border-white/10 text-white/55">
              <th className="pb-3 pr-4 font-medium">{PAYOUT_UI_COPY.colDistributor}</th>
              <th className="pb-3 pr-4 font-medium">{PAYOUT_UI_COPY.colAmount}</th>
              <th className="pb-3 pr-4 font-medium">{PAYOUT_UI_COPY.colStatus}</th>
              <th className="pb-3 pr-4 font-medium">{PAYOUT_UI_COPY.colCreated}</th>
              <th className="pb-3 font-medium">{PAYOUT_UI_COPY.colActions}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {items.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-6 text-center text-white/45">
                  {PAYOUT_UI_COPY.emptyPayouts}
                </td>
              </tr>
            ) : (
              items.map((p) => {
                const busy = busyId === p.id
                return (
                  <tr key={p.id} className="text-white/85">
                    <td className="py-3 pr-4">
                      <div className="font-medium text-white">{p.displayName}</div>
                      <div className="font-mono text-[11px] text-white/45">{p.distributorCode}</div>
                    </td>
                    <td className="py-3 pr-4">
                      {p.points} / {p.cny.toFixed(2)}
                    </td>
                    <td className="py-3 pr-4">{payoutStatusLabel(p.status)}</td>
                    <td className="py-3 pr-4 text-white/60">
                      {p.createdAt.slice(0, 16).replace("T", " ")}
                    </td>
                    <td className="py-3">
                      <div className="flex items-center gap-2">
                        {p.status === "requested" && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleAction(p.id, "approve")}
                              className="rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-xs text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                            >
                              {PAYOUT_UI_COPY.approveAction}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleAction(p.id, "reject")}
                              className="rounded-lg border border-rose-500/35 bg-rose-500/15 px-3 py-1.5 text-xs text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                            >
                              {PAYOUT_UI_COPY.rejectAction}
                            </button>
                          </>
                        )}
                        {p.status === "approved" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleAction(p.id, "pay")}
                            className="rounded-lg border border-[#66a7ea]/45 bg-[#66a7ea]/20 px-3 py-1.5 text-xs text-[#d5ebff] hover:bg-[#66a7ea]/30 disabled:opacity-50"
                          >
                            {PAYOUT_UI_COPY.payAction}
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
