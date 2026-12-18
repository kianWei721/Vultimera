"use client"

import { useState, type FormEvent } from "react"
import { CDKEY_COPY, ERROR_MESSAGE, type CdkeyKind, type CdkeyRecordDTO } from "@moto/shared"

const buttonStyle = "rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm hover:bg-white/10 disabled:opacity-50"
const fieldStyle = "block w-full rounded-lg border border-white/15 bg-slate-950 px-2 py-1.5"

async function bodyOrThrow<T>(response: Response): Promise<T> {
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok || !body) {
    const error = body && typeof body === "object" && "error" in body ? body.error : null
    throw new Error(typeof error === "string" ? error : ERROR_MESSAGE.INTERNAL)
  }
  return body as T
}

export function AdminCdkeyView({
  initialRecords,
  initialBatches,
  workflows,
}: {
  initialRecords: CdkeyRecordDTO[]
  initialBatches: string[]
  workflows: { id: string; title: string }[]
}) {
  const [kind, setKind] = useState<CdkeyKind>("points")
  const [records, setRecords] = useState(initialRecords)
  const [batches, setBatches] = useState(initialBatches)
  const [batch, setBatch] = useState(initialBatches[0] ?? "")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setError(null)
    setBusy(true)
    try {
      const expiry = String(form.get("expiresAt") ?? "")
      const response = await fetch("/api/admin/cdkeys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          count: Number(form.get("count")),
          value: kind === "points" ? Number(form.get("value")) : 0,
          maxUses: Number(form.get("maxUses")),
          workflowIds: kind === "workflow" ? form.getAll("workflowIds") : [],
          expiresAt: expiry ? new Date(expiry).toISOString() : null,
        }),
      })
      const result = await bodyOrThrow<{ batchId: string; records: CdkeyRecordDTO[] }>(response)
      setRecords(result.records)
      setBatches((previous) => [result.batchId, ...previous])
      setBatch(result.batchId)
    } catch (err) {
      setError(err instanceof Error ? err.message : ERROR_MESSAGE.INTERNAL)
    } finally {
      setBusy(false)
    }
  }

  async function loadBatch(id: string) {
    setError(null)
    setBusy(true)
    try {
      const result = await bodyOrThrow<{ records: CdkeyRecordDTO[] }>(
        await fetch(`/api/admin/cdkeys?batchId=${encodeURIComponent(id)}`),
      )
      setRecords(result.records)
      setBatch(id)
    } catch (err) {
      setError(err instanceof Error ? err.message : ERROR_MESSAGE.INTERNAL)
    } finally {
      setBusy(false)
    }
  }

  async function revoke(id: string) {
    if (!window.confirm(CDKEY_COPY.revokeConfirm)) return
    setError(null)
    setBusy(true)
    try {
      const { record } = await bodyOrThrow<{ record: CdkeyRecordDTO }>(
        await fetch(`/api/admin/cdkeys/${id}`, { method: "DELETE" }),
      )
      setRecords((previous) => previous.map((item) => item.id === id ? record : item))
    } catch (err) {
      setError(err instanceof Error ? err.message : ERROR_MESSAGE.INTERNAL)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <form onSubmit={(event) => void create(event)} className="space-y-4 rounded-xl border border-white/10 bg-white/5 p-4">
        <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-5">
          <label className="space-y-1">{CDKEY_COPY.kind}
            <select className={fieldStyle} value={kind} onChange={(event) => setKind(event.target.value === "workflow" ? "workflow" : "points")}>
              <option value="points">{CDKEY_COPY.points}</option>
              <option value="workflow">{CDKEY_COPY.workflow}</option>
            </select>
          </label>
          <label className="space-y-1">{CDKEY_COPY.issueCount}
            <input className={fieldStyle} name="count" type="number" min="1" max="100" defaultValue="1" required />
          </label>
          <label className="space-y-1">{CDKEY_COPY.maxUses}
            <input className={fieldStyle} name="maxUses" type="number" min="0" defaultValue="1" required />
          </label>
          {kind === "points" && (
            <label className="space-y-1">{CDKEY_COPY.points}
              <input className={fieldStyle} name="value" type="number" min="1" defaultValue="100" required />
            </label>
          )}
          <label className="space-y-1">{CDKEY_COPY.expiry}
            <input className={fieldStyle} name="expiresAt" type="datetime-local" />
          </label>
        </div>
        {kind === "workflow" && (
          <fieldset className="rounded-lg border border-white/10 p-3">
            <legend className="px-1 text-sm">{CDKEY_COPY.workflow}</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {workflows.map(({ id, title }) => (
                <label key={id} className="flex gap-2 text-sm">
                  <input type="checkbox" name="workflowIds" value={id} />{title}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <button type="submit" className={buttonStyle} disabled={busy}>{CDKEY_COPY.create}</button>
      </form>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {batches.length ? (
        <section className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-sm">{CDKEY_COPY.batch}
              <select className={fieldStyle} value={batch} disabled={busy} onChange={(event) => void loadBatch(event.target.value)}>
                {batches.map((id) => <option key={id} value={id}>{id}</option>)}
              </select>
            </label>
            <a className={buttonStyle} href={`/api/admin/cdkeys?format=csv&batchId=${encodeURIComponent(batch)}`}>{CDKEY_COPY.exportCsv}</a>
          </div>
          <ul className="space-y-2">
            {records.map((record) => (
              <li key={record.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/10 px-3 py-2 text-sm">
                <code className="break-all">{record.code}</code>
                <span>{CDKEY_COPY.usage} {record.usedCount} / {record.maxUses}</span>
                {record.revokedAt ? <span>{CDKEY_COPY.revoked}</span> : (
                  <button type="button" className={buttonStyle} disabled={busy} onClick={() => void revoke(record.id)}>{CDKEY_COPY.revoke}</button>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : <p className="text-sm text-slate-300">{CDKEY_COPY.noCodes}</p>}
    </>
  )
}
