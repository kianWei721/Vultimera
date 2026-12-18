"use client"

import { useState } from "react"
import { ADMIN_MESSAGE, ADMIN_UI_COPY } from "@moto/shared"
import type { AdminAnnouncementRecord } from "@moto/db"

export function AdminAnnouncementsView({
  initialAnnouncements,
}: {
  initialAnnouncements: AdminAnnouncementRecord[]
}) {
  const [list, setList] = useState<AdminAnnouncementRecord[]>(initialAnnouncements)
  const [title, setTitle] = useState("")
  const [content, setContent] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  async function handlePublish() {
    setSubmitting(true)
    setErrorMsg(null)
    try {
      const res = await fetch("/api/admin/announcements", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, content, active: true }),
      })
      const data = (await res.json()) as {
        error?: string
        announcement?: AdminAnnouncementRecord
      }
      if (!res.ok || !data.announcement) {
        setErrorMsg(data.error ?? ADMIN_MESSAGE.saveFailed)
        return
      }
      setList((prev) => [
        data.announcement!,
        ...prev.map((a) => ({ ...a, active: false })),
      ])
      setTitle("")
      setContent("")
    } catch {
      setErrorMsg(ADMIN_MESSAGE.saveFailed)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-6">
      <section className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.03] p-6">
        <div>
          <h1 className="text-xl font-semibold text-white">{ADMIN_UI_COPY.announcementsTitle}</h1>
          <p className="mt-1 text-xs text-white/60">{ADMIN_UI_COPY.announcementsSubtitle}</p>
        </div>

        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs text-white/70">
              {ADMIN_UI_COPY.announcementTitleLabel}
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-xl border border-white/15 bg-black/40 px-3.5 py-2 text-xs text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-white/70">
              {ADMIN_UI_COPY.announcementContentLabel}
            </label>
            <textarea
              rows={4}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="w-full rounded-xl border border-white/15 bg-black/40 px-3.5 py-2 text-xs text-white"
            />
          </div>
          {errorMsg ? (
            <p className="text-xs text-rose-200">{errorMsg}</p>
          ) : null}
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handlePublish()}
            className="rounded-xl bg-[#66a7ea] px-4 py-2 text-xs font-semibold text-[#06101c] disabled:opacity-50"
          >
            {submitting ? ADMIN_UI_COPY.saving : ADMIN_UI_COPY.publishAnnouncement}
          </button>
        </div>
      </section>

      <section className="space-y-3">
        {list.map((a) => (
          <article
            key={a.id}
            className="rounded-2xl border border-white/10 bg-white/[0.03] p-5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-[#66a7ea]/20 px-2.5 py-0.5 text-[11px] font-semibold text-[#bfe0ff]">
                  {ADMIN_UI_COPY.versionPrefix}
                  {a.version}
                </span>
                <span className="text-sm font-semibold text-white">{a.title}</span>
              </div>
              <span
                className={
                  a.active
                    ? "rounded-full border border-emerald-400/40 bg-emerald-400/15 px-2.5 py-0.5 text-[11px] text-emerald-300"
                    : "rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[11px] text-white/50"
                }
              >
                {a.active ? ADMIN_UI_COPY.activeBadge : ADMIN_UI_COPY.historyBadge}
              </span>
            </div>
            <p className="mt-2.5 whitespace-pre-wrap text-xs text-white/75">{a.content}</p>
            <p className="mt-2 text-[11px] text-white/40">{a.createdAt.slice(0, 19).replace("T", " ")}</p>
          </article>
        ))}
      </section>
    </div>
  )
}
