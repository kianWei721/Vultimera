"use client"

import { useState } from "react"
import { ADMIN_MESSAGE, ADMIN_UI_COPY } from "@moto/shared"
import type { AdminUserItemRecord } from "@moto/db"

interface AdminUsersViewProps {
  initialItems: AdminUserItemRecord[]
  initialTotal: number
  initialPageSize: number
}

export function AdminUsersView({
  initialItems,
  initialTotal,
  initialPageSize,
}: AdminUsersViewProps) {
  const [items, setItems] = useState<AdminUserItemRecord[]>(initialItems)
  const [total, setTotal] = useState(initialTotal)
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<"" | "active" | "disabled">("")
  const [loading, setLoading] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const [adjustTarget, setAdjustTarget] = useState<AdminUserItemRecord | null>(null)
  const [deltaStr, setDeltaStr] = useState("100")
  const [memo, setMemo] = useState("")

  async function fetchPage(nextPage: number, nextSearch = search, nextStatus = statusFilter) {
    setLoading(true)
    setErrorMsg(null)
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          page: nextPage,
          pageSize: initialPageSize,
          search: nextSearch.trim() || undefined,
          status: nextStatus || undefined,
        }),
      })
      const data = (await res.json()) as {
        error?: string
        items?: AdminUserItemRecord[]
        total?: number
        page?: number
      }
      if (!res.ok) {
        setErrorMsg(data.error ?? ADMIN_MESSAGE.loadFailed)
        return
      }
      setItems(data.items ?? [])
      setTotal(data.total ?? 0)
      setPage(data.page ?? nextPage)
    } catch {
      setErrorMsg(ADMIN_MESSAGE.loadFailed)
    } finally {
      setLoading(false)
    }
  }

  async function patchUser(userId: string, body: Record<string, unknown>) {
    setBusyId(userId)
    setErrorMsg(null)
    try {
      const res = await fetch(`/api/admin/users/${userId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
      const data = (await res.json()) as { error?: string; user?: AdminUserItemRecord }
      if (!res.ok || !data.user) {
        setErrorMsg(data.error ?? ADMIN_MESSAGE.saveFailed)
        return false
      }
      setItems((prev) => prev.map((u) => (u.id === userId ? data.user! : u)))
      return true
    } catch {
      setErrorMsg(ADMIN_MESSAGE.saveFailed)
      return false
    } finally {
      setBusyId(null)
    }
  }

  async function handleAdjustSubmit() {
    if (!adjustTarget) return
    const delta = Number(deltaStr)
    if (!Number.isInteger(delta) || delta === 0) {
      setErrorMsg(ADMIN_MESSAGE.invalidPointsDelta)
      return
    }
    const ok = await patchUser(adjustTarget.id, {
      pointsDelta: delta,
      adjustMemo: memo.trim() || undefined,
    })
    if (ok) {
      setAdjustTarget(null)
      setMemo("")
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / initialPageSize))

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
        <h1 className="text-xl font-semibold text-white">{ADMIN_UI_COPY.usersTitle}</h1>
        <p className="mt-1 text-xs text-white/60">{ADMIN_UI_COPY.usersSubtitle}</p>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={ADMIN_UI_COPY.searchPlaceholder}
            className="w-64 rounded-xl border border-white/15 bg-black/40 px-3.5 py-2 text-xs text-white placeholder:text-white/40 focus:border-[#66a7ea] focus:outline-none"
          />
          <select
            value={statusFilter}
            onChange={(e) => {
              const v = e.target.value as "" | "active" | "disabled"
              setStatusFilter(v)
              void fetchPage(1, search, v)
            }}
            className="rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-xs text-white"
          >
            <option value="">{ADMIN_UI_COPY.statusAll}</option>
            <option value="active">{ADMIN_UI_COPY.statusActive}</option>
            <option value="disabled">{ADMIN_UI_COPY.statusDisabled}</option>
          </select>
          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchPage(1)}
            className="rounded-xl bg-[#66a7ea] px-4 py-2 text-xs font-semibold text-[#06101c] disabled:opacity-50"
          >
            {ADMIN_UI_COPY.searchButton}
          </button>
          <span className="ml-auto text-xs text-white/50">
            {ADMIN_UI_COPY.totalPrefix} {total} {ADMIN_UI_COPY.totalSuffix}
          </span>
        </div>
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
              <th className="px-4 py-3">{ADMIN_UI_COPY.colAccount}</th>
              <th className="px-4 py-3">{ADMIN_UI_COPY.colStatus}</th>
              <th className="px-4 py-3">{ADMIN_UI_COPY.colAccess}</th>
              <th className="px-4 py-3">{ADMIN_UI_COPY.colPoints}</th>
              <th className="px-4 py-3 text-right">{ADMIN_UI_COPY.colActions}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/10">
            {items.map((u) => {
              const busy = busyId === u.id
              return (
                <tr key={u.id} className="hover:bg-white/[0.02]">
                  <td className="px-4 py-3">
                    <div className="font-medium text-white">{u.nickname ?? u.email ?? u.phone}</div>
                    <div className="text-[11px] text-white/45">
                      {u.email ?? u.phone ?? u.id.slice(0, 8)} · {u.role}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={
                        u.status === "active"
                          ? "rounded-full border border-emerald-400/35 bg-emerald-400/10 px-2.5 py-0.5 text-[11px] text-emerald-300"
                          : "rounded-full border border-rose-400/35 bg-rose-400/10 px-2.5 py-0.5 text-[11px] text-rose-300"
                      }
                    >
                      {u.status === "active" ? ADMIN_UI_COPY.statusActive : ADMIN_UI_COPY.statusDisabled}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="text-white/75">
                      {u.permanentAccess ? ADMIN_UI_COPY.permanentYes : ADMIN_UI_COPY.permanentNo}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-[#9ed0ff]">
                    {u.pointsBalance} / {u.pointsFrozen}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void patchUser(u.id, { permanentAccess: !u.permanentAccess })
                        }
                        className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-white/80 hover:bg-white/10 disabled:opacity-45"
                      >
                        {u.permanentAccess
                          ? ADMIN_UI_COPY.revokePermanent
                          : ADMIN_UI_COPY.grantPermanent}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setAdjustTarget(u)}
                        className="rounded-lg border border-[#66a7ea]/40 bg-[#66a7ea]/10 px-2.5 py-1 text-[11px] text-[#bfe0ff] hover:bg-[#66a7ea]/20 disabled:opacity-45"
                      >
                        {ADMIN_UI_COPY.adjustPointsAction}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void patchUser(u.id, {
                            status: u.status === "active" ? "disabled" : "active",
                          })
                        }
                        className="rounded-lg border border-rose-400/35 bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-200 hover:bg-rose-500/20 disabled:opacity-45"
                      >
                        {u.status === "active"
                          ? ADMIN_UI_COPY.disableAction
                          : ADMIN_UI_COPY.enableAction}
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>

      <div className="flex items-center justify-end gap-3 text-xs">
        <button
          type="button"
          disabled={page <= 1 || loading}
          onClick={() => void fetchPage(page - 1)}
          className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-white/75 disabled:opacity-40"
        >
          {ADMIN_UI_COPY.prevPage}
        </button>
        <span className="text-white/60">
          {page} / {totalPages}
        </span>
        <button
          type="button"
          disabled={page >= totalPages || loading}
          onClick={() => void fetchPage(page + 1)}
          className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-white/75 disabled:opacity-40"
        >
          {ADMIN_UI_COPY.nextPage}
        </button>
      </div>

      {adjustTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-white/15 bg-[#0c1018] p-6">
            <h3 className="text-sm font-semibold text-white">{ADMIN_UI_COPY.adjustDialogTitle}</h3>
            <p className="text-xs text-white/60">
              {adjustTarget.nickname ?? adjustTarget.email ?? adjustTarget.phone} ·{" "}
              {adjustTarget.pointsBalance}
            </p>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs text-white/70">
                  {ADMIN_UI_COPY.adjustDeltaLabel}
                </label>
                <input
                  type="number"
                  value={deltaStr}
                  onChange={(e) => setDeltaStr(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-black/40 px-3.5 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-white/70">
                  {ADMIN_UI_COPY.adjustMemoLabel}
                </label>
                <input
                  type="text"
                  value={memo}
                  onChange={(e) => setMemo(e.target.value)}
                  placeholder={ADMIN_UI_COPY.adjustMemoPlaceholder}
                  className="w-full rounded-xl border border-white/15 bg-black/40 px-3.5 py-2 text-xs text-white"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs text-white/75"
              >
                {ADMIN_UI_COPY.cancel}
              </button>
              <button
                type="button"
                disabled={busyId === adjustTarget.id}
                onClick={() => void handleAdjustSubmit()}
                className="rounded-xl bg-[#66a7ea] px-4 py-2 text-xs font-semibold text-[#06101c] disabled:opacity-45"
              >
                {ADMIN_UI_COPY.adjustConfirm}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
