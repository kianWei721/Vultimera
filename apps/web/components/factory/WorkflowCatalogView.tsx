"use client"

import Link from "next/link"
import { useState } from "react"
import { CDKEY_COPY, FACTORY_UI_COPY, GENERATE_UI_COPY } from "@moto/shared"
import type { PublicWorkflowDTO } from "@moto/domain"
import { TiltCard } from "@/components/ui/TiltCard"

interface WorkflowCatalogViewProps {
  workflows: PublicWorkflowDTO[]
  pinnedIds: string[]
  unlockedIds: string[]
  search: string
  startingId: string | null
  pinBusyId: string | null
  errorMessage: string | null
  onSearchChange: (value: string) => void
  onTogglePin: (workflowId: string) => void
  onStartWorkflow: (workflow: PublicWorkflowDTO) => void
}

type CategoryKey = "all" | "pinned" | "eye" | "nose" | "lift" | "showcase"

const CATEGORIES: readonly { key: CategoryKey; label: string }[] = [
  { key: "all", label: FACTORY_UI_COPY.categoryAll },
  { key: "pinned", label: FACTORY_UI_COPY.categoryPinned },
  { key: "eye", label: FACTORY_UI_COPY.categoryEye },
  { key: "nose", label: FACTORY_UI_COPY.categoryNose },
  { key: "lift", label: FACTORY_UI_COPY.categoryLift },
  { key: "showcase", label: FACTORY_UI_COPY.categoryShowcase },
]

function matchesCategory(wf: PublicWorkflowDTO, key: CategoryKey, pinnedSet: Set<string>): boolean {
  if (key === "all") return true
  if (key === "pinned") return pinnedSet.has(wf.id)
  const text = `${wf.title} ${wf.subtitle ?? ""} ${wf.id}`
  if (key === "eye") return /眼|眉|卧蚕|eye|eyebrow|eyelid/i.test(text)
  if (key === "nose") return /鼻|nose/i.test(text)
  if (key === "lift") return /提升|拉皮|额头|天鹅颈|针剂|facelift|lift/i.test(text)
  return /展示|面诊|看脸|三视图|social|showcase/i.test(text)
}

function WorkflowCard({
  wf,
  unlocked,
  pinned,
  starting,
  pinBusy,
  onTogglePin,
  onStart,
}: {
  wf: PublicWorkflowDTO
  unlocked: boolean
  pinned: boolean
  starting: boolean
  pinBusy: boolean
  onTogglePin: () => void
  onStart: () => void
}) {
  const totalSlots = wf.steps.reduce((sum, s) => sum + s.inputSlots.length, 0)
  const isAvailable = wf.status === "published"

  return (
    <TiltCard strength={4} className="cijing-glass group flex flex-col justify-between rounded-2xl p-5">
      <div>
        <div className="mb-3 flex items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={
                isAvailable
                  ? "rounded-full border border-[#246a55]/25 bg-[#246a55]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#1f5d4a]"
                  : "rounded-full border border-[#181613]/12 bg-[#181613]/[0.04] px-2.5 py-0.5 text-[11px] text-[#5f5950]"
              }
            >
              {isAvailable ? FACTORY_UI_COPY.badgeAvailable : FACTORY_UI_COPY.badgeComingSoon}
            </span>
            {wf.subtitle ? (
              <span className="rounded-full border border-[#9e753b]/30 bg-[#9e753b]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#855f2a]">
                {wf.subtitle}
              </span>
            ) : null}
            <span className="rounded-full border border-[#181613]/10 bg-white/70 px-2.5 py-0.5 text-[11px] text-[#5f5950]">
              {unlocked
                ? FACTORY_UI_COPY.badgeUnlocked
                : wf.unlockPricePoints > 0
                  ? `${FACTORY_UI_COPY.unlockPricePrefix} ${wf.unlockPricePoints} ${GENERATE_UI_COPY.pointsUnit}`
                  : CDKEY_COPY.locked}
            </span>
          </div>

          <button
            type="button"
            disabled={pinBusy}
            onClick={onTogglePin}
            className={
              pinned
                ? "shrink-0 rounded-full border border-[#9e753b]/45 bg-[#9e753b]/12 px-2.5 py-1 text-[11px] font-medium text-[#855f2a] transition hover:bg-[#9e753b]/20 disabled:opacity-50"
                : "shrink-0 rounded-full border border-[#181613]/12 bg-white/75 px-2.5 py-1 text-[11px] text-[#5f5950] transition hover:border-[#9e753b]/40 hover:text-[#181613] disabled:opacity-50"
            }
          >
            {pinned ? FACTORY_UI_COPY.unpinAction : FACTORY_UI_COPY.pinAction}
          </button>
        </div>

        <h3 className="text-base font-semibold text-[#181613] transition group-hover:text-[#855f2a]">
          {wf.title}
        </h3>
        {wf.summary ? <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-[#5f5950]">{wf.summary}</p> : null}

        <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-[#5f5950]">
          <span className="cijing-inset rounded-lg px-2 py-0.5 font-mono tabular-nums">
            {wf.stepCount} {FACTORY_UI_COPY.stepUnit}
          </span>
          <span className="cijing-inset rounded-lg px-2 py-0.5 font-mono tabular-nums">
            {totalSlots} {FACTORY_UI_COPY.slotUnit}
          </span>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {wf.steps.slice(0, 4).map((s) => (
            <span
              key={s.id}
              className="rounded-md bg-[#181613]/[0.045] px-2 py-0.5 text-[11px] text-[#5f5950]"
            >
              {s.sequenceLabel} · {s.title}
            </span>
          ))}
        </div>
      </div>

      <button
        type="button"
        disabled={!isAvailable || !unlocked || starting}
        onClick={onStart}
        className="cijing-cta mt-5 w-full rounded-xl px-4 py-2.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45"
      >
        {starting ? FACTORY_UI_COPY.startingAction : unlocked ? FACTORY_UI_COPY.startAction : CDKEY_COPY.locked}
      </button>
    </TiltCard>
  )
}

export function WorkflowCatalogView({
  workflows,
  pinnedIds,
  unlockedIds,
  search,
  startingId,
  pinBusyId,
  errorMessage,
  onSearchChange,
  onTogglePin,
  onStartWorkflow,
}: WorkflowCatalogViewProps) {
  const [activeCategory, setActiveCategory] = useState<CategoryKey>("all")
  const pinnedSet = new Set(pinnedIds)
  const unlocked = new Set(unlockedIds)

  const q = search.trim().toLowerCase()
  const filtered = workflows.filter((w) => {
    const matchText =
      !q ||
      w.title.toLowerCase().includes(q) ||
      (w.subtitle ?? "").toLowerCase().includes(q) ||
      w.id.toLowerCase().includes(q)
    return matchText && matchesCategory(w, activeCategory, pinnedSet)
  })

  const pinnedList = pinnedIds
    .map((id) => workflows.find((w) => w.id === id))
    .filter((w): w is PublicWorkflowDTO => Boolean(w))

  return (
    <div className="space-y-7">
      <div className="cijing-glass flex flex-col gap-4 rounded-3xl p-6 md:flex-row md:items-end md:justify-between">
        <div className="space-y-3">
          <div>
            <h1 className="cijing-serif text-2xl font-semibold tracking-tight text-[#181613] sm:text-[26px]">
              {FACTORY_UI_COPY.pageTitle}
            </h1>
            <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-[#5f5950]">
              {FACTORY_UI_COPY.pageSubtitle}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {CATEGORIES.map((cat) => {
              const active = activeCategory === cat.key
              return (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => setActiveCategory(cat.key)}
                  className={
                    active
                      ? "rounded-full border border-[#9e753b]/45 bg-[#9e753b]/12 px-3.5 py-1.5 text-xs font-semibold text-[#855f2a]"
                      : "rounded-full border border-[#181613]/10 bg-white/75 px-3.5 py-1.5 text-xs font-medium text-[#5f5950] transition hover:border-[#9e753b]/40 hover:text-[#181613]"
                  }
                >
                  {cat.label}
                </button>
              )
            })}
          </div>
        </div>

        <div className="w-full md:w-80">
          <Link
            className="mb-2 inline-block text-xs font-semibold text-[#9e753b] hover:underline"
            href="/account/redeem"
          >
            {CDKEY_COPY.redeemTitle}
          </Link>
          <input
            type="search"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={FACTORY_UI_COPY.searchPlaceholder}
            className="cijing-inset w-full rounded-xl px-4 py-2.5 text-xs text-[#181613] outline-none transition placeholder:text-[#8b8378] focus:border-[#9e753b] focus:bg-white"
          />
        </div>
      </div>

      {errorMessage ? (
        <div className="rounded-xl border border-rose-500/25 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          {errorMessage}
        </div>
      ) : null}

      {pinnedList.length > 0 && !q && activeCategory === "all" ? (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#181613]">{FACTORY_UI_COPY.pinnedHeading}</h2>
            <span className="font-mono text-xs tabular-nums text-[#8b8378]">
              {pinnedList.length} / 6 · {FACTORY_UI_COPY.pinnedLimitHint}
            </span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {pinnedList.map((wf) => (
              <WorkflowCard
                key={`pin-${wf.id}`}
                wf={wf}
                unlocked={unlocked.has(wf.id)}
                pinned
                starting={startingId === wf.id}
                pinBusy={pinBusyId === wf.id}
                onTogglePin={() => onTogglePin(wf.id)}
                onStart={() => onStartWorkflow(wf)}
              />
            ))}
          </div>
        </section>
      ) : null}

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#181613]">{FACTORY_UI_COPY.allHeading}</h2>
          <span className="font-mono text-xs tabular-nums text-[#8b8378]">{filtered.length}</span>
        </div>

        {filtered.length === 0 ? (
          <div className="cijing-glass rounded-2xl border-dashed p-12 text-center">
            <p className="text-sm font-semibold text-[#181613]">{FACTORY_UI_COPY.emptySearchTitle}</p>
            <p className="mt-1 text-xs text-[#5f5950]">{FACTORY_UI_COPY.emptySearchDesc}</p>
            <button
              type="button"
              onClick={() => {
                onSearchChange("")
                setActiveCategory("all")
              }}
              className="mt-4 rounded-full border border-[#181613]/15 bg-white px-4 py-1.5 text-xs font-medium text-[#181613] hover:border-[#9e753b]"
            >
              {FACTORY_UI_COPY.clearSearch}
            </button>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((wf) => (
              <WorkflowCard
                key={wf.id}
                wf={wf}
                unlocked={unlocked.has(wf.id)}
                pinned={pinnedSet.has(wf.id)}
                starting={startingId === wf.id}
                pinBusy={pinBusyId === wf.id}
                onTogglePin={() => onTogglePin(wf.id)}
                onStart={() => onStartWorkflow(wf)}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
