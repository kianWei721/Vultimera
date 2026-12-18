"use client"

import { useState } from "react"
import {
  ADMIN_MESSAGE,
  ORG_INVITE_ROLES,
  ORG_MEMBER_ROLES,
  ORG_UI_COPY,
  ROLE_LABELS,
  type OrgInviteRole,
  type OrgMemberRole,
  type TenantRole,
} from "@moto/shared"
import type { OrgInviteRecord, OrgMemberWithUsageRecord, OrgSummaryRecord } from "@moto/db"

interface MembersManagerProps {
  initialTenant: OrgSummaryRecord | null
  initialMembers: OrgMemberWithUsageRecord[]
  initialInvites: OrgInviteRecord[]
}

interface MemberDraft {
  role: OrgMemberRole
  department: string
  pointQuota: string
}

function toMemberRole(raw: string): OrgMemberRole {
  return (ORG_MEMBER_ROLES as readonly string[]).includes(raw) ? (raw as OrgMemberRole) : "designer"
}

export function MembersManager({
  initialTenant,
  initialMembers,
  initialInvites,
}: MembersManagerProps) {
  const [members, setMembers] = useState<OrgMemberWithUsageRecord[]>(initialMembers)
  const [invites, setInvites] = useState<OrgInviteRecord[]>(initialInvites)
  const [drafts, setDrafts] = useState<Record<string, MemberDraft>>(() => {
    const map: Record<string, MemberDraft> = {}
    for (const m of initialMembers) {
      map[m.userId] = {
        role: toMemberRole(m.role),
        department: m.department ?? "",
        pointQuota: m.pointQuota === null ? "" : String(m.pointQuota),
      }
    }
    return map
  })

  const [inviteRole, setInviteRole] = useState<OrgInviteRole>("designer")
  const [inviteMaxUses, setInviteMaxUses] = useState("5")
  const [inviteExpireHours, setInviteExpireHours] = useState("72")
  const [busyId, setBusyId] = useState<string | null>(null)
  const [creatingInvite, setCreatingInvite] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function refreshAll() {
    const [mRes, iRes] = await Promise.all([
      fetch("/api/tenants/members", { cache: "no-store" }),
      fetch("/api/tenants/invites", { cache: "no-store" }),
    ])
    if (mRes.ok) {
      const mData = (await mRes.json()) as { members: OrgMemberWithUsageRecord[] }
      setMembers(mData.members)
      const nextDrafts: Record<string, MemberDraft> = {}
      for (const m of mData.members) {
        nextDrafts[m.userId] = {
          role: toMemberRole(m.role),
          department: m.department ?? "",
          pointQuota: m.pointQuota === null ? "" : String(m.pointQuota),
        }
      }
      setDrafts(nextDrafts)
    }
    if (iRes.ok) {
      const iData = (await iRes.json()) as { invites: OrgInviteRecord[] }
      setInvites(iData.invites)
    }
  }

  async function handleSaveMember(userId: string) {
    const draft = drafts[userId]
    if (!draft) return
    setBusyId(userId)
    setNotice(null)
    setError(null)
    try {
      const quotaVal = draft.pointQuota.trim() === "" ? null : Number(draft.pointQuota.trim())
      const res = await fetch(`/api/tenants/members/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: draft.role,
          department: draft.department.trim() || null,
          pointQuota: quotaVal,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setError(data.error ?? ADMIN_MESSAGE.saveFailed)
        return
      }
      setNotice(ORG_UI_COPY.savedNotice)
      await refreshAll()
    } finally {
      setBusyId(null)
    }
  }

  async function handleRemoveMember(userId: string) {
    setBusyId(userId)
    setNotice(null)
    setError(null)
    try {
      const res = await fetch(`/api/tenants/members/${userId}`, { method: "DELETE" })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setError(data.error ?? ADMIN_MESSAGE.saveFailed)
        return
      }
      setNotice(ORG_UI_COPY.savedNotice)
      await refreshAll()
    } finally {
      setBusyId(null)
    }
  }

  async function handleCreateInvite() {
    setCreatingInvite(true)
    setNotice(null)
    setError(null)
    try {
      const res = await fetch("/api/tenants/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: inviteRole,
          maxUses: Number(inviteMaxUses),
          expiresInHours: inviteExpireHours.trim() === "" ? null : Number(inviteExpireHours),
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setError(data.error ?? ADMIN_MESSAGE.saveFailed)
        return
      }
      setNotice(ORG_UI_COPY.inviteCreatedNotice)
      await refreshAll()
    } finally {
      setCreatingInvite(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-white">{ORG_UI_COPY.pageTitle}</h1>
          <p className="mt-1 text-sm text-white/60">{ORG_UI_COPY.pageSubtitle}</p>
        </div>
        {initialTenant && (
          <div className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2 text-xs text-white/75">
            <span>{initialTenant.name}</span>
            <span className="mx-2 text-white/30">·</span>
            <span>
              {ORG_UI_COPY.seatSummaryPrefix}: {members.length} / {initialTenant.seatLimit}
            </span>
          </div>
        )}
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

      <section className="rounded-2xl border border-white/10 bg-[#0d121b] p-5">
        <h2 className="mb-4 text-sm font-semibold text-white">{ORG_UI_COPY.membersHeading}</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 text-white/55">
                <th className="pb-3 pr-4 font-medium">{ORG_UI_COPY.colMember}</th>
                <th className="pb-3 pr-4 font-medium">{ORG_UI_COPY.colRole}</th>
                <th className="pb-3 pr-4 font-medium">{ORG_UI_COPY.colDepartment}</th>
                <th className="pb-3 pr-4 font-medium">{ORG_UI_COPY.colMonthlyUsage}</th>
                <th className="pb-3 font-medium">{ORG_UI_COPY.colActions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {members.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-white/45">
                    {ORG_UI_COPY.noMembers}
                  </td>
                </tr>
              ) : (
                members.map((m) => {
                  const d = drafts[m.userId] ?? {
                    role: toMemberRole(m.role),
                    department: m.department ?? "",
                    pointQuota: m.pointQuota === null ? "" : String(m.pointQuota),
                  }
                  const busy = busyId === m.userId
                  return (
                    <tr key={m.userId} className="text-white/85">
                      <td className="py-3 pr-4">
                        <div className="font-medium text-white">{m.nickname ?? m.email ?? m.phone ?? m.userId}</div>
                        <div className="text-[11px] text-white/45">{m.email ?? m.phone ?? m.userId}</div>
                      </td>
                      <td className="py-3 pr-4">
                        <select
                          value={d.role}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [m.userId]: { ...d, role: toMemberRole(e.target.value) },
                            }))
                          }
                          className="rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-xs text-white"
                        >
                          {ORG_MEMBER_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABELS[r]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 pr-4">
                        <input
                          type="text"
                          value={d.department}
                          placeholder={ORG_UI_COPY.departmentPlaceholder}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [m.userId]: { ...d, department: e.target.value },
                            }))
                          }
                          className="w-36 rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-xs text-white"
                        />
                      </td>
                      <td className="py-3 pr-4">
                        <div className="flex items-center gap-2">
                          <span className="text-white/70">{m.monthlyUsedPoints} /</span>
                          <input
                            type="number"
                            min={0}
                            value={d.pointQuota}
                            placeholder={ORG_UI_COPY.quotaPlaceholder}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [m.userId]: { ...d, pointQuota: e.target.value },
                              }))
                            }
                            className="w-28 rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>
                      </td>
                      <td className="py-3">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSaveMember(m.userId)}
                            className="rounded-lg border border-[#66a7ea]/45 bg-[#66a7ea]/15 px-3 py-1.5 text-xs text-[#bfe0ff] hover:bg-[#66a7ea]/25 disabled:opacity-50"
                          >
                            {busy ? ORG_UI_COPY.saving : ORG_UI_COPY.saveMember}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRemoveMember(m.userId)}
                            className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
                          >
                            {ORG_UI_COPY.removeMember}
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-2xl border border-white/10 bg-[#0d121b] p-5">
        <h2 className="mb-4 text-sm font-semibold text-white">{ORG_UI_COPY.invitesHeading}</h2>
        <div className="mb-5 grid gap-3 rounded-xl border border-white/10 bg-black/25 p-4 sm:grid-cols-4">
          <label className="text-xs text-white/70">
            <span className="mb-1 block">{ORG_UI_COPY.inviteRoleLabel}</span>
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as OrgInviteRole)}
              className="w-full rounded-lg border border-white/15 bg-black/50 px-2.5 py-2 text-xs text-white"
            >
              {ORG_INVITE_ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-white/70">
            <span className="mb-1 block">{ORG_UI_COPY.inviteMaxUsesLabel}</span>
            <input
              type="number"
              min={1}
              max={1000}
              value={inviteMaxUses}
              onChange={(e) => setInviteMaxUses(e.target.value)}
              className="w-full rounded-lg border border-white/15 bg-black/50 px-2.5 py-2 text-xs text-white"
            />
          </label>
          <label className="text-xs text-white/70">
            <span className="mb-1 block">{ORG_UI_COPY.inviteExpireHoursLabel}</span>
            <input
              type="number"
              min={1}
              value={inviteExpireHours}
              onChange={(e) => setInviteExpireHours(e.target.value)}
              className="w-full rounded-lg border border-white/15 bg-black/50 px-2.5 py-2 text-xs text-white"
            />
          </label>
          <div className="flex items-end">
            <button
              type="button"
              disabled={creatingInvite}
              onClick={() => void handleCreateInvite()}
              className="w-full rounded-lg border border-[#66a7ea]/45 bg-[#66a7ea]/20 px-4 py-2 text-xs font-medium text-[#d5ebff] hover:bg-[#66a7ea]/30 disabled:opacity-50"
            >
              {creatingInvite ? ORG_UI_COPY.creatingInvite : ORG_UI_COPY.createInviteButton}
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 text-white/55">
                <th className="pb-2.5 pr-4 font-medium">{ORG_UI_COPY.colCode}</th>
                <th className="pb-2.5 pr-4 font-medium">{ORG_UI_COPY.colRole}</th>
                <th className="pb-2.5 pr-4 font-medium">{ORG_UI_COPY.colUses}</th>
                <th className="pb-2.5 font-medium">{ORG_UI_COPY.colExpires}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {invites.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-5 text-center text-white/45">
                    {ORG_UI_COPY.noInvites}
                  </td>
                </tr>
              ) : (
                invites.map((inv) => (
                  <tr key={inv.id} className="text-white/85">
                    <td className="py-2.5 pr-4 font-mono text-[#bfe0ff]">{inv.code}</td>
                    <td className="py-2.5 pr-4">{ROLE_LABELS[(inv.role as TenantRole) ?? "designer"] ?? inv.role}</td>
                    <td className="py-2.5 pr-4">
                      {inv.usedCount} / {inv.maxUses}
                    </td>
                    <td className="py-2.5 text-white/60">
                      {inv.expiresAt ? inv.expiresAt.slice(0, 16).replace("T", " ") : ORG_UI_COPY.neverExpires}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
