"use client"

import { useState } from "react"
import { ADMIN_MESSAGE, ADMIN_UI_COPY } from "@moto/shared"

export interface AdminWorkflowRowItem {
  id: string
  title: string
  subtitle: string | null
  status: string
  sortWeight: number
  unlockPricePoints: number
  stepCount: number
}

export function AdminWorkflowsView({ initialRows }: { initialRows: AdminWorkflowRowItem[] }) {
  const [rows, setRows] = useState<AdminWorkflowRowItem[]>(initialRows)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  async function toggleStatus(row: AdminWorkflowRowItem) {
    setBusyId(row.id)
    setErrorMsg(null)
    const nextStatus = row.status === "published" ? "draft" : "published"
    try {
      const res = await fetch(`/api/admin/workflows/${row.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      })
      const data = (await res.json()) as { error?: string }
      if (!res.ok) {
        setErrorMsg(data.error ?? ADMIN_MESSAGE.saveFailed)
        return
      }
      setRows((prev) => prev.map((x) => (x.id === row.id ? { ...x, status: nextStatus } : x)))
    } catch {
      setErrorMsg(ADMIN_MESSAGE.saveFailed)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
        <h1 className="text-xl font-semibold text-white">{ADMIN_UI_COPY.workflowsTitle}</h1>
        <p className="mt-1 text-xs text-white/60">{ADMIN_UI_COPY.workflowsSubtitle}</p>
      </section>

      {errorMsg ? (
        <div className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {errorMsg}
        </div>
      ) : null}

      <section className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {rows.map((row) => (
          <div
            key={row.id}
            className="flex flex-col justify-between rounded-2xl border border-white/10 bg-white/[0.03] p-5"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-white/45">{row.id}</span>
                <span className="rounded-full border border-white/15 bg-white/5 px-2.5 py-0.5 text-[11px] text-white/75">
                  {row.status}
                </span>
              </div>
              <h3 className="mt-2 text-sm font-semibold text-white">{row.title}</h3>
              <p className="mt-1 text-xs text-white/55">
                {row.stepCount} {ADMIN_UI_COPY.stepsUnit} · {row.subtitle ?? "-"}
              </p>
            </div>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                disabled={busyId === row.id}
                onClick={() => void toggleStatus(row)}
                className="rounded-lg border border-[#66a7ea]/40 bg-[#66a7ea]/10 px-3 py-1.5 text-xs text-[#bfe0ff] hover:bg-[#66a7ea]/20 disabled:opacity-45"
              >
                {row.status === "published" ? ADMIN_UI_COPY.draftAction : ADMIN_UI_COPY.publishAction}
              </button>
            </div>
          </div>
        ))}
      </section>
    </div>
  )
}
