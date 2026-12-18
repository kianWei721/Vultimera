"use client"

import { useEffect, useState } from "react"
import {
  FACTORY_UI_COPY,
  GENERATE_MESSAGE,
  MANUAL_STEP_COPY,
  MAX_UPLOAD_BYTES,
  UPLOAD_MESSAGE,
  type WorkflowRunDTO,
} from "@moto/shared"

interface LibraryAssetItem {
  id: string
  url: string
  favorite: boolean
}

interface ManualStepProps {
  workflowId: string
  stepId: string
  workflowRunId: string
  slotId?: string
  isManualKind: boolean
  disabled: boolean
  onApplied: (run: WorkflowRunDTO, message: string) => void
}

type ManualMode = "upload" | "library" | "url"

export function ManualStep({
  workflowId,
  stepId,
  workflowRunId,
  slotId,
  isManualKind,
  disabled,
  onApplied,
}: ManualStepProps) {
  const [mode, setMode] = useState<ManualMode>("upload")
  const [busy, setBusy] = useState(false)
  const [urlInput, setUrlInput] = useState("")
  const [libraryLoading, setLibraryLoading] = useState(false)
  const [libraryAssets, setLibraryAssets] = useState<LibraryAssetItem[]>([])
  const [pickedAssetId, setPickedAssetId] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  async function loadLibraryAssets() {
    setLibraryLoading(true)
    setErrorMsg(null)
    try {
      const res = await fetch("/api/bootstrap?view=assets", { cache: "no-store" })
      if (!res.ok) return
      const data = (await res.json()) as {
        snapshot?: { assets?: LibraryAssetItem[] }
      }
      const list = data.snapshot?.assets ?? []
      setLibraryAssets(list)
      if (list[0] && !pickedAssetId) setPickedAssetId(list[0].id)
    } finally {
      setLibraryLoading(false)
    }
  }

  useEffect(() => {
    if (mode === "library" && libraryAssets.length === 0) {
      void loadLibraryAssets()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])

  async function submitManualReference(payload: { assetId?: string; url?: string }) {
    const res = await fetch(
      `/api/automation-workflows/${workflowId}/steps/${stepId}/manual-reference`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workflowRunId,
          slotId,
          ...payload,
        }),
      },
    )
    const data = (await res.json()) as {
      error?: string
      run?: WorkflowRunDTO
      message?: string
    }
    if (!res.ok || !data.run) {
      setErrorMsg(data.error ?? UPLOAD_MESSAGE.manualSubmitFailed)
      return
    }
    onApplied(data.run, data.message ?? UPLOAD_MESSAGE.manualOverrideSuccess)
  }

  async function handleFileSelected(file: File | null) {
    if (!file || disabled) return
    if (file.size > MAX_UPLOAD_BYTES) {
      setErrorMsg(UPLOAD_MESSAGE.fileTooLarge)
      return
    }
    setBusy(true)
    setErrorMsg(null)
    try {
      const form = new FormData()
      form.append("file", file)
      form.append("workflowId", workflowId)
      const upRes = await fetch("/api/upload", { method: "POST", body: form })
      const upData = (await upRes.json()) as {
        error?: string
        asset?: { id: string; url: string }
      }
      if (!upRes.ok || !upData.asset) {
        setErrorMsg(upData.error ?? UPLOAD_MESSAGE.uploadFailed)
        return
      }
      await submitManualReference({ assetId: upData.asset.id })
    } catch {
      setErrorMsg(UPLOAD_MESSAGE.uploadFailed)
    } finally {
      setBusy(false)
    }
  }

  async function handleSubmitUrl() {
    const trimmed = urlInput.trim()
    if (!trimmed) {
      setErrorMsg(UPLOAD_MESSAGE.sourceRequired)
      return
    }
    if (
      !trimmed.startsWith("http://") &&
      !trimmed.startsWith("https://") &&
      !trimmed.startsWith("/library/") &&
      !trimmed.startsWith("/api/uploads/")
    ) {
      setErrorMsg(GENERATE_MESSAGE.invalidRefUrl)
      return
    }
    setBusy(true)
    setErrorMsg(null)
    try {
      await submitManualReference({ url: trimmed })
      setUrlInput("")
    } catch {
      setErrorMsg(UPLOAD_MESSAGE.manualSubmitFailed)
    } finally {
      setBusy(false)
    }
  }

  async function handleSubmitLibrary() {
    if (!pickedAssetId) {
      setErrorMsg(UPLOAD_MESSAGE.sourceRequired)
      return
    }
    setBusy(true)
    setErrorMsg(null)
    try {
      await submitManualReference({ assetId: pickedAssetId })
    } catch {
      setErrorMsg(UPLOAD_MESSAGE.manualSubmitFailed)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-4 rounded-2xl border border-[#9e753b]/30 bg-[#9e753b]/6 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-[#181613]">
            {isManualKind ? FACTORY_UI_COPY.manualStepNotice : MANUAL_STEP_COPY.overrideHeading}
          </p>
          <p className="mt-1 text-[11px] text-[#5f5950]">
            {isManualKind ? MANUAL_STEP_COPY.manualBadge : MANUAL_STEP_COPY.overrideSubtitle}
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-full border border-[#181613]/10 bg-white/80 p-1">
          {(
            [
              ["upload", MANUAL_STEP_COPY.tabUpload],
              ["library", MANUAL_STEP_COPY.tabLibrary],
              ["url", MANUAL_STEP_COPY.tabUrl],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              disabled={disabled || busy}
              onClick={() => {
                setErrorMsg(null)
                setMode(key)
              }}
              className={
                mode === key
                  ? "rounded-full bg-[#9e753b]/15 px-3 py-1 text-[11px] font-semibold text-[#855f2a]"
                  : "rounded-full px-3 py-1 text-[11px] text-[#5f5950] hover:text-[#181613]"
              }
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {mode === "upload" ? (
        <div className="mt-4 flex flex-col gap-3 rounded-xl border border-dashed border-[#9e753b]/40 bg-white/60 p-5 text-center">
          <p className="text-xs text-[#5f5950]">{MANUAL_STEP_COPY.uploadHint}</p>
          <div>
            <label
              className={
                disabled || busy
                  ? "inline-flex cursor-not-allowed items-center rounded-xl bg-[#181613]/10 px-4 py-2 text-xs font-medium text-[#8b8378]"
                  : "cijing-cta inline-flex cursor-pointer items-center rounded-xl px-4 py-2 text-xs font-semibold"
              }
            >
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={disabled || busy}
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null
                  e.target.value = ""
                  void handleFileSelected(f)
                }}
                className="hidden"
              />
              {busy ? MANUAL_STEP_COPY.uploadingButton : MANUAL_STEP_COPY.uploadButton}
            </label>
          </div>
        </div>
      ) : null}

      {mode === "library" ? (
        <div className="mt-4 space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              disabled={libraryLoading}
              onClick={() => void loadLibraryAssets()}
              className="text-[11px] font-medium text-[#9e753b] hover:underline disabled:opacity-50"
            >
              {MANUAL_STEP_COPY.libraryRefresh}
            </button>
          </div>

          {libraryLoading ? (
            <p className="py-6 text-center text-xs text-[#5f5950]">{MANUAL_STEP_COPY.libraryLoading}</p>
          ) : libraryAssets.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#5f5950]">{MANUAL_STEP_COPY.libraryEmpty}</p>
          ) : (
            <>
              <div className="grid max-h-56 grid-cols-3 gap-2.5 overflow-y-auto sm:grid-cols-4">
                {libraryAssets.map((asset) => {
                  const selected = pickedAssetId === asset.id
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() => setPickedAssetId(asset.id)}
                      className={
                        selected
                          ? "overflow-hidden rounded-lg border-2 border-[#9e753b] bg-white"
                          : "overflow-hidden rounded-lg border border-[#181613]/10 bg-white/80 hover:border-[#9e753b]/50"
                      }
                    >
                      <img
                        src={asset.url}
                        alt={asset.id}
                        className="aspect-square w-full object-cover"
                      />
                    </button>
                  )
                })}
              </div>
              <button
                type="button"
                disabled={disabled || busy || !pickedAssetId}
                onClick={() => void handleSubmitLibrary()}
                className="cijing-cta rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-45"
              >
                {busy ? MANUAL_STEP_COPY.submittingButton : MANUAL_STEP_COPY.libraryUseButton}
              </button>
            </>
          )}
        </div>
      ) : null}

      {mode === "url" ? (
        <div className="mt-4 flex flex-wrap gap-2">
          <input
            type="url"
            disabled={disabled || busy}
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder={MANUAL_STEP_COPY.urlPlaceholder}
            className="cijing-inset flex-1 rounded-xl px-3.5 py-2 text-xs text-[#181613] outline-none placeholder:text-[#8b8378] focus:border-[#9e753b] focus:bg-white disabled:opacity-50"
          />
          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => void handleSubmitUrl()}
            className="cijing-cta rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-45"
          >
            {busy ? MANUAL_STEP_COPY.submittingButton : MANUAL_STEP_COPY.urlSubmitButton}
          </button>
        </div>
      ) : null}

      {errorMsg ? (
        <div className="mt-3 rounded-lg border border-rose-500/25 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {errorMsg}
        </div>
      ) : null}
    </div>
  )
}
