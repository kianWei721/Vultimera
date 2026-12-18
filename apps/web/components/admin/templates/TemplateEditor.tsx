"use client"

import { useEffect, useState, type FormEvent } from "react"
import type { AdminTemplateDetail, AdminTemplatePatch, AdminTemplateSummary } from "@moto/db"
import { ADMIN_TEMPLATE_COPY as COPY, ASPECT_RATIOS, ERROR_MESSAGE, IMAGE_SIZE_OPTIONS } from "@moto/shared"

type Candidate = NonNullable<AdminTemplatePatch["prompts"]>[number]
type FormFields = Required<AdminTemplatePatch>
type ScalarFields = Omit<FormFields, "prompts">
type FormMode = { kind: "create" } | { kind: "edit"; template: AdminTemplateDetail }
type TemplateList = { templates: AdminTemplateSummary[]; total: number; page: number; pageSize: number }

const api = "/api/admin/templates"
const inputClass = "w-full rounded-lg border border-white/15 bg-[#101319] px-3 py-2 text-sm"
const buttonClass = "rounded-lg border border-white/15 px-3 py-1.5 text-sm hover:bg-white/10 disabled:opacity-40"
const blank: FormFields = {
  name: "", summary: "", systemPrompt: null, recommendedModel: null,
  recommendedAspectRatio: "3:4", recommendedImageSize: "2K",
  referenceImageSlots: 0, requiredReferenceImages: 0, requiresReferenceImage: false,
  hideSystemPrompt: true, allowUserPromptInput: true, lockModel: false, lockAspectRatio: false, lockImageSize: false,
  promptPlaceholder: null, coverImage: null, enabled: true, sortWeight: 0, prompts: [],
}

function editorFields(mode: FormMode): FormFields {
  if (mode.kind === "create") return blank
  const { id, scope, updatedAt, ...fields } = mode.template
  return fields
}

function buildPatch(initial: FormFields, current: FormFields): AdminTemplatePatch {
  const { prompts, ...scalars } = current
  const patch: AdminTemplatePatch = {}
  function includeIfChanged<Key extends keyof ScalarFields>(key: Key) {
    if (initial[key] !== scalars[key]) patch[key] = scalars[key]
  }
  for (const key of Object.keys(scalars) as (keyof ScalarFields)[]) includeIfChanged(key)

  const candidatesChanged = prompts.length !== initial.prompts.length ||
    prompts.some((item, index) => {
      const previous = initial.prompts[index]
      return item.id !== previous?.id || item.label !== previous.label || item.prompt !== previous.prompt
    })
  if (candidatesChanged) {
    const previous = new Map(initial.prompts.map((item) => [item.id, item.prompt]))
    patch.prompts = prompts.map((item) => ({ ...item, prompt: previous.get(item.id) === item.prompt ? "" : item.prompt }))
  }
  return patch
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...options })
  const body = await response.json().catch(() => null)
  if (!response.ok || !body) throw new Error(body?.error ?? ERROR_MESSAGE.INTERNAL)
  return body as T
}

function confirmClear(clear: () => void) {
  if (window.confirm(COPY.clearConfirm)) clear()
}

function TemplateForm({ mode, busy, onSave, onClose }: {
  mode: FormMode
  busy: boolean
  onSave: (id: string, payload: AdminTemplatePatch) => Promise<void>
  onClose: () => void
}) {
  const [initial] = useState(() => editorFields(mode))
  const [values, setValues] = useState(initial)
  const [id, setId] = useState(mode.kind === "edit" ? mode.template.id : "")
  const [notice, setNotice] = useState("")

  function setField<Key extends keyof FormFields>(key: Key, value: FormFields[Key]) {
    setValues((current) => ({ ...current, [key]: value }))
  }

  function setCandidate(index: number, update: Partial<Candidate>) {
    setField("prompts", values.prompts.map((item, itemIndex) => itemIndex === index ? { ...item, ...update } : item))
  }

  function addCandidate() {
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    const candidateId = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
    setField("prompts", [...values.prompts, { id: candidateId, label: "", prompt: "" }])
  }

  function moveCandidate(index: number, direction: -1 | 1) {
    const prompts = [...values.prompts]
    const next = index + direction
    const selected = prompts[index]
    const adjacent = prompts[next]
    if (!selected || !adjacent) return
    prompts[index] = adjacent
    prompts[next] = selected
    setField("prompts", prompts)
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setNotice("")
    const payload = mode.kind === "create" ? values : buildPatch(initial, values)
    if (Object.keys(payload).length === 0) {
      setNotice(COPY.noChanges)
      return
    }
    await onSave(id, payload)
  }

  const textFields = [
    ["name", COPY.name], ["summary", COPY.summary], ["recommendedModel", COPY.model],
    ["promptPlaceholder", COPY.placeholder], ["coverImage", COPY.cover],
  ] as const
  const numberFields = [
    ["referenceImageSlots", COPY.slots], ["requiredReferenceImages", COPY.requiredRefs], ["sortWeight", COPY.order],
  ] as const
  const flags = [
    ["enabled", COPY.enabled], ["lockModel", COPY.lockModel], ["lockAspectRatio", COPY.lockRatio],
    ["lockImageSize", COPY.lockSize], ["requiresReferenceImage", COPY.requireRef],
    ["allowUserPromptInput", COPY.allowUserPrompt], ["hideSystemPrompt", COPY.hideSystemPrompt],
  ] as const

  return (
    <section className="rounded-2xl border border-white/10 bg-[#101319] p-5">
      <h2 className="mb-4 text-lg font-semibold">{mode.kind === "create" ? COPY.create : COPY.edit}</h2>
      <form onSubmit={(event) => void handleSubmit(event)}>
        <fieldset disabled={busy} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label>{COPY.id}<input className={inputClass} value={id} onChange={(event) => setId(event.target.value)} required
              pattern="[a-z0-9\-]{3,40}" readOnly={mode.kind === "edit"} /></label>
            {textFields.map(([key, label]) => (
              <label key={key}>{label}<input className={inputClass} value={values[key] ?? ""} required={key === "name"}
                onChange={(event) => setField(key, key === "name" || key === "summary" ? event.target.value : event.target.value || null)} /></label>
            ))}
            <label>{COPY.ratio}<select className={inputClass} value={values.recommendedAspectRatio}
              onChange={(event) => setField("recommendedAspectRatio", event.target.value)}>
              {ASPECT_RATIOS.map((value) => <option key={value}>{value}</option>)}
            </select></label>
            <label>{COPY.size}<select className={inputClass} value={values.recommendedImageSize}
              onChange={(event) => setField("recommendedImageSize", event.target.value)}>
              {IMAGE_SIZE_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select></label>
            {numberFields.map(([key, label]) => (
              <label key={key}>{label}<input className={inputClass} type="number" step={1}
                min={key === "sortWeight" ? undefined : 0}
                max={key === "sortWeight" ? undefined : 6} value={values[key]}
                onChange={(event) => setField(key, Number(event.target.value))} /></label>
            ))}
          </div>
          <div className="flex flex-wrap gap-4">
            {flags.map(([key, label]) => (
              <label key={key} className="flex items-center gap-2">
                <input type="checkbox" checked={values[key]} onChange={(event) => setField(key, event.target.checked)} />
                {label}
              </label>
            ))}
          </div>
          <label className="block">{COPY.mainPrompt}<textarea className={inputClass} rows={5} value={values.systemPrompt ?? ""}
            onChange={(event) => setField("systemPrompt", event.target.value)} /></label>
          {mode.kind === "edit" && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <button type="button" className={buttonClass} onClick={() => confirmClear(() => setField("systemPrompt", null))}>{COPY.clear}</button>
              <span className="text-white/65">{initial.systemPrompt !== null && values.systemPrompt === null ? COPY.markedForClear : COPY.blankPreserves}</span>
            </div>
          )}
          <fieldset className="space-y-3 rounded-xl border border-white/10 p-3">
            <legend className="px-2">{COPY.candidates}</legend>
            {values.prompts.map((item, index) => (
              <div key={item.id} className="space-y-2 rounded-lg border border-white/10 p-3">
                <label className="block">{COPY.candidateLabel}<input className={inputClass} value={item.label} required
                  onChange={(event) => setCandidate(index, { label: event.target.value })} /></label>
                <label className="block">{COPY.candidatePrompt}<textarea className={inputClass} rows={3} value={item.prompt ?? ""}
                  required={!initial.prompts.some((candidate) => candidate.id === item.id)}
                  onChange={(event) => setCandidate(index, { prompt: event.target.value })} /></label>
                <div className="flex flex-wrap gap-2">
                  <button className={buttonClass} type="button" disabled={index === 0} onClick={() => moveCandidate(index, -1)}>{COPY.moveUp}</button>
                  <button className={buttonClass} type="button" disabled={index === values.prompts.length - 1}
                    onClick={() => moveCandidate(index, 1)}>{COPY.moveDown}</button>
                  {initial.prompts.some((candidate) => candidate.id === item.id) && (
                    <button className={buttonClass} type="button"
                      onClick={() => confirmClear(() => setCandidate(index, { prompt: null }))}>{COPY.clear}</button>
                  )}
                  <button className={buttonClass} type="button"
                    onClick={() => setField("prompts", values.prompts.filter((candidate) => candidate.id !== item.id))}>{COPY.removeCandidate}</button>
                </div>
                {item.prompt === null && <p className="text-sm text-white/65">{COPY.markedForClear}</p>}
              </div>
            ))}
            <button className={buttonClass} type="button" disabled={values.prompts.length >= 6} onClick={addCandidate}>{COPY.addCandidate}</button>
          </fieldset>
          <div className="flex gap-2">
            <button className={buttonClass} type="submit">{COPY.save}</button>
            <button className={buttonClass} type="button" onClick={onClose}>{COPY.close}</button>
          </div>
          {notice && <p role="status">{notice}</p>}
        </fieldset>
      </form>
    </section>
  )
}

export function TemplateEditor() {
  const [page, setPage] = useState(1)
  const [list, setList] = useState<TemplateList | null>(null)
  const [mode, setMode] = useState<FormMode | null>(null)
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  useEffect(() => {
    const controller = new AbortController()
    void request<TemplateList>(`${api}?page=${page}`, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setList(data) })
      .catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message) })
    return () => controller.abort()
  }, [page, revision])

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError("")
    setNotice("")
    try {
      await action()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : ERROR_MESSAGE.INTERNAL)
    } finally {
      setBusy(false)
    }
  }

  async function save(id: string, payload: AdminTemplatePatch) {
    await run(async () => {
      const create = mode?.kind === "create"
      await request(create ? api : `${api}/${encodeURIComponent(id)}`, {
        method: create ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(create ? { id, ...payload } : payload),
      })
      setMode(null)
      setNotice(COPY.saved)
      setRevision((current) => current + 1)
    })
  }

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{COPY.title}</h1>
        <button className={buttonClass} type="button" disabled={busy || mode !== null}
          onClick={() => { setError(""); setNotice(""); setMode({ kind: "create" }) }}>{COPY.create}</button>
      </header>
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {mode && <TemplateForm mode={mode} busy={busy} onSave={save} onClose={() => setMode(null)} />}
      {list ? (
        <>
          <ul aria-label={COPY.title} className="divide-y divide-white/10 rounded-2xl border border-white/10">
            {list.templates.map((template) => (
              <li key={template.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <h2 className="font-semibold">{template.name}</h2>
                  <p className="text-sm text-white/60">{template.id} · {template.enabled ? COPY.enabled : COPY.disabled} · {COPY.mainPromptLength(template.systemPromptLength)}</p>
                </div>
                <div className="flex gap-2">
                  <button className={buttonClass} type="button" disabled={busy || mode !== null}
                    onClick={() => void run(async () => {
                      const { template: detail } = await request<{ template: AdminTemplateDetail }>(`${api}/${encodeURIComponent(template.id)}`)
                      setMode({ kind: "edit", template: detail })
                    })}>{COPY.edit}</button>
                  <button className={buttonClass} type="button" disabled={busy || mode !== null}
                    onClick={() => {
                      if (!window.confirm(COPY.deleteConfirm)) return
                      void run(async () => {
                        await request(`${api}/${encodeURIComponent(template.id)}`, { method: "DELETE" })
                        setNotice(COPY.deleted)
                        if (list.templates.length === 1 && page > 1) setPage(page - 1)
                        setRevision((current) => current + 1)
                      })
                    }}>{COPY.delete}</button>
                </div>
              </li>
            ))}
            {list.templates.length === 0 && <li className="p-4">{COPY.empty}</li>}
          </ul>
          <div className="flex items-center justify-between text-sm">
            <button className={buttonClass} type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>{COPY.previousPage}</button>
            <span>{COPY.progress(list.page, list.total)}</span>
            <button className={buttonClass} type="button" disabled={page * list.pageSize >= list.total}
              onClick={() => setPage(page + 1)}>{COPY.nextPage}</button>
          </div>
        </>
      ) : !error && <p role="status">{COPY.loading}</p>}
    </div>
  )
}
