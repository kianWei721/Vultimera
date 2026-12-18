"use client"

import { useState } from "react"
import { ADMIN_MESSAGE, ADMIN_UI_COPY } from "@moto/shared"
import type { AdminModelRouteRecord } from "@moto/db"

export function AdminPricingView({ initialRoutes }: { initialRoutes: AdminModelRouteRecord[] }) {
  const [routes, setRoutes] = useState<AdminModelRouteRecord[]>(initialRoutes)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [savedId, setSavedId] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  function updateField(id: string, updater: (r: AdminModelRouteRecord) => AdminModelRouteRecord) {
    setRoutes((prev) => prev.map((r) => (r.id === id ? updater(r) : r)))
  }

  async function handleSave(route: AdminModelRouteRecord) {
    setSavingId(route.id)
    setSavedId(null)
    setErrorMsg(null)
    try {
      const res = await fetch("/api/admin/routes", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          routeId: route.id,
          pricePoints: route.pricePoints,
          priceOverride: route.priceOverride,
          enabled: route.enabled,
        }),
      })
      const data = (await res.json()) as { error?: string; route?: AdminModelRouteRecord }
      if (!res.ok || !data.route) {
        setErrorMsg(data.error ?? ADMIN_MESSAGE.saveFailed)
        return
      }
      setRoutes((prev) => prev.map((r) => (r.id === route.id ? data.route! : r)))
      setSavedId(route.id)
    } catch {
      setErrorMsg(ADMIN_MESSAGE.saveFailed)
    } finally {
      setSavingId(null)
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
        <h1 className="text-xl font-semibold text-white">{ADMIN_UI_COPY.pricingTitle}</h1>
        <p className="mt-1 text-xs text-white/60">{ADMIN_UI_COPY.pricingSubtitle}</p>
      </section>

      {errorMsg ? (
        <div className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {errorMsg}
        </div>
      ) : null}

      <section className="overflow-x-auto rounded-2xl border border-white/10 bg-white/[0.03]">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-white/10 bg-black/30 text-white/55">
            <tr>
              <th className="px-4 py-3">{ADMIN_UI_COPY.colRoute}</th>
              <th className="px-4 py-3">{ADMIN_UI_COPY.colBasePrice}</th>
              <th className="px-4 py-3">{ADMIN_UI_COPY.col1k}</th>
              <th className="px-4 py-3">{ADMIN_UI_COPY.col2k}</th>
              <th className="px-4 py-3">{ADMIN_UI_COPY.col4k}</th>
              <th className="px-4 py-3">{ADMIN_UI_COPY.colEnabled}</th>
              <th className="px-4 py-3 text-right">{ADMIN_UI_COPY.colActions}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/10">
            {routes.map((r) => (
              <tr key={r.id}>
                <td className="px-4 py-3">
                  <div className="font-medium text-white">{r.label}</div>
                  <div className="text-[11px] text-white/45">
                    {r.id} · {r.modelId}
                  </div>
                </td>
                <td className="px-4 py-3">
                  <input
                    type="number"
                    min={0}
                    value={r.pricePoints}
                    onChange={(e) =>
                      updateField(r.id, (cur) => ({
                        ...cur,
                        pricePoints: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-20 rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-white"
                  />
                </td>
                {(["1K", "2K", "4K"] as const).map((sz) => (
                  <td key={sz} className="px-4 py-3">
                    <input
                      type="number"
                      min={0}
                      value={r.priceOverride[sz]}
                      onChange={(e) =>
                        updateField(r.id, (cur) => ({
                          ...cur,
                          priceOverride: {
                            ...cur.priceOverride,
                            [sz]: Math.max(0, Number(e.target.value) || 0),
                          },
                        }))
                      }
                      className="w-20 rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-white"
                    />
                  </td>
                ))}
                <td className="px-4 py-3">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={r.enabled}
                      onChange={(e) =>
                        updateField(r.id, (cur) => ({ ...cur, enabled: e.target.checked }))
                      }
                      className="h-4 w-4 accent-[#66a7ea]"
                    />
                    <span>{r.enabled ? ADMIN_UI_COPY.enabledLabel : ADMIN_UI_COPY.disabledLabel}</span>
                  </label>
                </td>
                <td className="px-4 py-3 text-right">
                  <div className="flex flex-col items-end gap-1">
                    <button
                      type="button"
                      disabled={savingId === r.id}
                      onClick={() => void handleSave(r)}
                      className="rounded-lg bg-[#66a7ea] px-3.5 py-1.5 text-[11px] font-semibold text-[#06101c] disabled:opacity-50"
                    >
                      {savingId === r.id ? ADMIN_UI_COPY.saving : ADMIN_UI_COPY.savePrice}
                    </button>
                    {savedId === r.id ? (
                      <span className="text-[11px] text-emerald-300">{ADMIN_UI_COPY.savedHint}</span>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}
