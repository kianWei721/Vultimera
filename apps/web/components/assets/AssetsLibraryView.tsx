"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import {
  ASSET_CATEGORY,
  ASSET_MESSAGE,
  ASSETS_UI_COPY,
  MAX_UPLOAD_BYTES,
  UPLOAD_MESSAGE,
  type AssetFolderGroup,
  type AssetItemDTO,
  type SessionUser,
} from "@moto/shared"
import { classifyAssetFolderGroup, type PersonalAssetCategory } from "@moto/domain"
import { WorkspaceHeader } from "@/components/workspace/WorkspaceHeader"
import { PorcelainBackdrop } from "@/components/ui/PorcelainBackdrop"
import { TiltCard } from "@/components/ui/TiltCard"
import { buildZipArchive } from "@/lib/zip-builder"

interface AssetsLibraryViewProps {
  embedded?: boolean
  initialGroup: AssetFolderGroup
  initialUser: SessionUser | null
  initialAssets: AssetItemDTO[]
  initialGeneratedCount: number
  maxGeneratedAssets: number
}

const CONSENT_STORAGE_KEY = "moto_download_consent_v1"

const PERSONAL_CATS = Object.entries(ASSET_CATEGORY) as Array<[PersonalAssetCategory, string]>

export function AssetsLibraryView({
  embedded = false,
  initialGroup,
  initialUser,
  initialAssets,
  initialGeneratedCount,
  maxGeneratedAssets,
}: AssetsLibraryViewProps) {
  const [assets, setAssets] = useState<AssetItemDTO[]>(initialAssets)
  const [generatedCount, setGeneratedCount] = useState(initialGeneratedCount)
  const [activeGroup, setActiveGroup] = useState(initialGroup)
  const [activeSubfolder, setActiveSubfolder] = useState<string>("all")
  const [activePersonalCat, setActivePersonalCat] = useState<PersonalAssetCategory | "all">("all")
  const [favoritesOnly, setFavoritesOnly] = useState(false)

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [busyId, setBusyId] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [zipping, setZipping] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const [previewAsset, setPreviewAsset] = useState<AssetItemDTO | null>(null)
  const [pendingDownload, setPendingDownload] = useState<
    | { kind: "single"; asset: AssetItemDTO }
    | { kind: "zip"; targets: AssetItemDTO[] }
    | null
  >(null)

  const workflowSubfolders = useMemo(() => {
    const set = new Set<string>()
    for (const a of assets) {
      if (a.folder.startsWith("/workflows/")) set.add(a.folder)
    }
    return [...set].sort()
  }, [assets])

  const visibleAssets = useMemo(() => {
    return assets.filter((a) => {
      if (favoritesOnly && !a.favorite) return false
      if (activeGroup === "all") return true
      const grp = classifyAssetFolderGroup(a.folder, a.taskId)
      if (activeGroup === "workflows") {
        if (grp !== "workflows") return false
        if (activeSubfolder !== "all" && a.folder !== activeSubfolder) return false
        return true
      }
      if (activeGroup === "store") return grp === "store"
      if (activeGroup === "personal") {
        if (grp !== "personal") return false
        if (activePersonalCat !== "all" && a.category !== activePersonalCat) return false
        return true
      }
      return true
    })
  }, [assets, favoritesOnly, activeGroup, activeSubfolder, activePersonalCat])

  function hasDownloadConsent(): boolean {
    try {
      return window.sessionStorage.getItem(CONSENT_STORAGE_KEY) === "1"
    } catch {
      return false
    }
  }

  function grantDownloadConsent() {
    try {
      window.sessionStorage.setItem(CONSENT_STORAGE_KEY, "1")
    } catch {
      // ignore
    }
  }

  async function toggleFavorite(asset: AssetItemDTO) {
    setBusyId(asset.id)
    setErrorMsg(null)
    try {
      const res = await fetch(`/api/assets/${asset.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ favorite: !asset.favorite }),
      })
      const data = (await res.json()) as { error?: string; asset?: AssetItemDTO }
      if (!res.ok || !data.asset) {
        setErrorMsg(data.error ?? ASSET_MESSAGE.favoriteFailed)
        return
      }
      setAssets((prev) => prev.map((x) => (x.id === asset.id ? data.asset! : x)))
      if (previewAsset?.id === asset.id) setPreviewAsset(data.asset)
    } catch {
      setErrorMsg(ASSET_MESSAGE.favoriteFailed)
    } finally {
      setBusyId(null)
    }
  }

  async function handleDelete(asset: AssetItemDTO) {
    setBusyId(asset.id)
    setErrorMsg(null)
    try {
      const res = await fetch(`/api/assets/${asset.id}`, { method: "DELETE" })
      const data = (await res.json()) as { error?: string }
      if (!res.ok) {
        setErrorMsg(data.error ?? ASSET_MESSAGE.deleteFailed)
        return
      }
      setAssets((prev) => prev.filter((x) => x.id !== asset.id))
      if (asset.taskId) setGeneratedCount((c) => Math.max(0, c - 1))
      setSelectedIds((prev) => {
        const next = new Set(prev)
        next.delete(asset.id)
        return next
      })
      if (previewAsset?.id === asset.id) setPreviewAsset(null)
    } catch {
      setErrorMsg(ASSET_MESSAGE.deleteFailed)
    } finally {
      setBusyId(null)
    }
  }

  function triggerSingleDownload(asset: AssetItemDTO) {
    const a = document.createElement("a")
    a.href = `/api/assets/${asset.id}/download`
    a.download = `vultimera-${asset.id.slice(0, 8)}`
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  async function executeZipDownload(targets: AssetItemDTO[]) {
    setZipping(true)
    setErrorMsg(null)
    try {
      const entries: Array<{ name: string; data: Uint8Array }> = []
      for (let i = 0; i < targets.length; i++) {
        const asset = targets[i]!
        const res = await fetch(`/api/assets/${asset.id}/download`)
        if (!res.ok) continue
        const ct = res.headers.get("content-type") ?? "image/png"
        const ext = ct.includes("webp") ? "webp" : ct.includes("jpeg") ? "jpg" : "png"
        const folderClean = asset.folder.replace(/^\/+/, "").replace(/[^a-zA-Z0-9_\-\u4e00-\u9fff/]/g, "_")
        const prefix = folderClean ? `${folderClean}/` : ""
        entries.push({
          name: `${prefix}${String(i + 1).padStart(2, "0")}-${asset.id.slice(0, 8)}.${ext}`,
          data: new Uint8Array(await res.arrayBuffer()),
        })
      }
      if (entries.length === 0) {
        setErrorMsg(ASSET_MESSAGE.zipBuildFailed)
        return
      }
      const zipBytes = buildZipArchive(entries)
      const blob = new Blob([zipBytes], { type: "application/zip" })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `vultimera-assets-${entries.length}.zip`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch {
      setErrorMsg(ASSET_MESSAGE.zipBuildFailed)
    } finally {
      setZipping(false)
    }
  }

  function requestSingleDownload(asset: AssetItemDTO) {
    if (hasDownloadConsent()) {
      triggerSingleDownload(asset)
      return
    }
    setPendingDownload({ kind: "single", asset })
  }

  function requestZipDownload() {
    const targets = visibleAssets.filter((a) => selectedIds.has(a.id))
    if (targets.length === 0) {
      setErrorMsg(ASSET_MESSAGE.zipEmptySelection)
      return
    }
    if (hasDownloadConsent()) {
      void executeZipDownload(targets)
      return
    }
    setPendingDownload({ kind: "zip", targets })
  }

  function confirmConsentAndDownload() {
    if (!pendingDownload) return
    grantDownloadConsent()
    const action = pendingDownload
    setPendingDownload(null)
    if (action.kind === "single") {
      triggerSingleDownload(action.asset)
    } else {
      void executeZipDownload(action.targets)
    }
  }

  async function handlePersonalUpload(file: File | null) {
    if (!file) return
    if (file.size > MAX_UPLOAD_BYTES) {
      setErrorMsg(UPLOAD_MESSAGE.fileTooLarge)
      return
    }
    setUploading(true)
    setErrorMsg(null)
    try {
      const form = new FormData()
      form.append("file", file)
      const upRes = await fetch("/api/upload", { method: "POST", body: form })
      const upData = (await upRes.json()) as { error?: string; asset?: { id: string } }
      if (!upRes.ok || !upData.asset) {
        setErrorMsg(upData.error ?? UPLOAD_MESSAGE.uploadFailed)
        return
      }
      const category: PersonalAssetCategory =
        activePersonalCat === "all" ? "portrait" : activePersonalCat
      const tagRes = await fetch("/api/account/personal-reference-assets", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ category, assetId: upData.asset.id }),
      })
      const tagData = (await tagRes.json()) as { error?: string; asset?: AssetItemDTO }
      if (!tagRes.ok || !tagData.asset) {
        setErrorMsg(tagData.error ?? UPLOAD_MESSAGE.uploadFailed)
        return
      }
      setAssets((prev) => [tagData.asset!, ...prev])
    } catch {
      setErrorMsg(UPLOAD_MESSAGE.uploadFailed)
    } finally {
      setUploading(false)
    }
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleSelectAllVisible() {
    const allVisibleSelected =
      visibleAssets.length > 0 && visibleAssets.every((a) => selectedIds.has(a.id))
    if (allVisibleSelected) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(visibleAssets.map((a) => a.id)))
    }
  }

  const groupTabs: Array<{ id: AssetFolderGroup; label: string }> = [
    { id: "all", label: ASSETS_UI_COPY.tabAll },
    { id: "workflows", label: ASSETS_UI_COPY.tabWorkflows },
    { id: "store", label: ASSETS_UI_COPY.tabStore },
    { id: "personal", label: ASSETS_UI_COPY.tabPersonal },
  ]

  return (
    <div
      className={
        embedded
          ? "min-w-0 text-[#181613]"
          : "relative isolate min-h-screen bg-[#f7f4ee] text-[#181613]"
      }
    >
      {!embedded ? <PorcelainBackdrop intensity="subtle" /> : null}
      {!embedded && <WorkspaceHeader user={initialUser} pointsBalance={initialUser?.pointsBalance ?? 0} />}

      <main className="relative z-10 mx-auto max-w-[1480px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {/* Header & capacity banner */}
        <section className="cijing-glass rounded-3xl p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="cijing-serif text-2xl font-semibold tracking-tight text-[#181613] sm:text-[26px]">
                {ASSETS_UI_COPY.pageTitle}
              </h1>
              <p className="mt-1 text-xs text-[#5f5950]">{ASSETS_UI_COPY.pageSubtitle}</p>
            </div>

            <div className="cijing-inset rounded-xl px-4 py-2 text-xs">
              <span className="text-[#5f5950]">{ASSETS_UI_COPY.usagePrefix}: </span>
              <span className="font-mono font-semibold tabular-nums text-[#9e753b]">
                {generatedCount} / {maxGeneratedAssets}
              </span>
            </div>
          </div>

          <p className="mt-4 rounded-xl border border-[#a45e16]/25 bg-[#a45e16]/10 px-4 py-2.5 text-xs text-[#7d470e]">
            {ASSET_MESSAGE.capacityNoticePrefix}
            {maxGeneratedAssets}
            {ASSET_MESSAGE.capacityNoticeSuffix}
          </p>
        </section>

        {/* Tabs & bulk actions */}
        <section className="cijing-glass space-y-3 rounded-3xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {groupTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveGroup(tab.id)
                    setActiveSubfolder("all")
                    setActivePersonalCat("all")
                  }}
                  className={
                    activeGroup === tab.id
                      ? "rounded-full border border-[#9e753b]/45 bg-[#9e753b]/12 px-4 py-1.5 text-xs font-semibold text-[#855f2a]"
                      : "rounded-full border border-[#181613]/10 bg-white/75 px-4 py-1.5 text-xs text-[#5f5950] transition hover:border-[#9e753b]/40 hover:text-[#181613]"
                  }
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <label className="cijing-inset flex cursor-pointer items-center gap-2 rounded-full px-3.5 py-1.5 text-xs text-[#181613]">
                <input
                  type="checkbox"
                  checked={favoritesOnly}
                  onChange={(e) => setFavoritesOnly(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#9e753b]"
                />
                <span>{ASSETS_UI_COPY.favoritesOnly}</span>
              </label>

              {visibleAssets.length > 0 ? (
                <button
                  type="button"
                  onClick={toggleSelectAllVisible}
                  className="rounded-full border border-[#181613]/12 bg-white px-3.5 py-1.5 text-xs font-medium text-[#5f5950] hover:border-[#9e753b]/45 hover:text-[#181613]"
                >
                  {visibleAssets.every((a) => selectedIds.has(a.id))
                    ? ASSETS_UI_COPY.clearSelection
                    : ASSETS_UI_COPY.selectAll}
                </button>
              ) : null}

              <button
                type="button"
                disabled={zipping || selectedIds.size === 0}
                onClick={requestZipDownload}
                className="cijing-cta rounded-full px-4 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45"
              >
                {zipping
                  ? ASSETS_UI_COPY.zipDownloading
                  : `${ASSETS_UI_COPY.zipDownloadButton} (${ASSETS_UI_COPY.selectedCountPrefix} ${selectedIds.size} ${ASSETS_UI_COPY.itemUnit})`}
              </button>
            </div>
          </div>

          {/* Workflow subfolders */}
          {activeGroup === "workflows" && workflowSubfolders.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-[#181613]/10 pt-3">
              <button
                type="button"
                onClick={() => setActiveSubfolder("all")}
                className={
                  activeSubfolder === "all"
                    ? "rounded-lg bg-[#1a1815] px-3 py-1 text-[11px] font-medium text-white"
                    : "rounded-lg bg-[#181613]/[0.05] px-3 py-1 text-[11px] text-[#5f5950] hover:text-[#181613]"
                }
              >
                {ASSETS_UI_COPY.allSubfolders}
              </button>
              {workflowSubfolders.map((folder) => (
                <button
                  key={folder}
                  type="button"
                  onClick={() => setActiveSubfolder(folder)}
                  className={
                    activeSubfolder === folder
                      ? "rounded-lg bg-[#9e753b]/15 px-3 py-1 text-[11px] font-semibold text-[#855f2a]"
                      : "rounded-lg bg-[#181613]/[0.05] px-3 py-1 text-[11px] text-[#5f5950] hover:text-[#181613]"
                  }
                >
                  {folder.replace("/workflows/", "")}
                </button>
              ))}
            </div>
          ) : null}

          {/* Personal reference categories + upload */}
          {activeGroup === "personal" ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#181613]/10 pt-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActivePersonalCat("all")}
                  className={
                    activePersonalCat === "all"
                      ? "rounded-lg bg-[#1a1815] px-3 py-1 text-[11px] font-medium text-white"
                      : "rounded-lg bg-[#181613]/[0.05] px-3 py-1 text-[11px] text-[#5f5950] hover:text-[#181613]"
                  }
                >
                  {ASSETS_UI_COPY.allSubfolders}
                </button>
                {PERSONAL_CATS.map(([catKey, label]) => (
                  <button
                    key={catKey}
                    type="button"
                    onClick={() => setActivePersonalCat(catKey)}
                    className={
                      activePersonalCat === catKey
                        ? "rounded-lg bg-[#9e753b]/15 px-3 py-1 text-[11px] font-semibold text-[#855f2a]"
                        : "rounded-lg bg-[#181613]/[0.05] px-3 py-1 text-[11px] text-[#5f5950] hover:text-[#181613]"
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>

              <label className="cursor-pointer rounded-full border border-[#9e753b]/45 bg-[#9e753b]/12 px-3.5 py-1.5 text-xs font-semibold text-[#855f2a] transition hover:bg-[#9e753b]/20">
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={uploading}
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null
                    e.target.value = ""
                    void handlePersonalUpload(f)
                  }}
                  className="hidden"
                />
                {uploading ? ASSETS_UI_COPY.uploadingPersonal : ASSETS_UI_COPY.uploadPersonalButton}
              </label>
            </div>
          ) : null}
        </section>

        {errorMsg ? (
          <div className="rounded-xl border border-rose-500/25 bg-rose-50 px-4 py-3 text-xs text-rose-800">
            {errorMsg}
          </div>
        ) : null}

        {/* Grid */}
        {visibleAssets.length === 0 ? (
          <section className="cijing-glass rounded-3xl border-dashed p-14 text-center">
            <p className="text-sm font-semibold text-[#181613]">{ASSETS_UI_COPY.emptyTitle}</p>
            <p className="mt-1.5 text-xs text-[#5f5950]">{ASSETS_UI_COPY.emptyDesc}</p>
            <div className="mt-5 flex justify-center gap-3">
              <Link
                href="/generate"
                className="rounded-full border border-[#181613]/15 bg-white px-4 py-2 text-xs font-medium text-[#181613] hover:border-[#9e753b]"
              >
                {ASSETS_UI_COPY.goGenerateLink}
              </Link>
              <Link
                href="/factory"
                className="cijing-cta rounded-full px-4 py-2 text-xs font-semibold"
              >
                {ASSETS_UI_COPY.goFactoryLink}
              </Link>
            </div>
          </section>
        ) : (
          <section className="grid gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
            {visibleAssets.map((asset) => {
              const checked = selectedIds.has(asset.id)
              const busy = busyId === asset.id
              return (
                <TiltCard
                  key={asset.id}
                  strength={4}
                  className={
                    checked
                      ? "cijing-glass overflow-hidden rounded-2xl border-2 border-[#9e753b]"
                      : "cijing-glass overflow-hidden rounded-2xl"
                  }
                >
                  <div className="relative aspect-[4/3] bg-[#ede7dc]">
                    <button
                      type="button"
                      onClick={() => setPreviewAsset(asset)}
                      className="h-full w-full"
                    >
                      <img
                        src={asset.url}
                        alt={asset.folder}
                        className="h-full w-full object-cover"
                      />
                    </button>

                    <label className="absolute left-2.5 top-2.5 flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg bg-white/85 shadow-sm backdrop-blur">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelect(asset.id)}
                        className="h-3.5 w-3.5 accent-[#9e753b]"
                      />
                    </label>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void toggleFavorite(asset)}
                      className={
                        asset.favorite
                          ? "absolute right-2.5 top-2.5 rounded-full border border-[#9e753b]/50 bg-[#1a1815]/85 px-2.5 py-0.5 text-[11px] font-medium text-[#e4c99a] backdrop-blur"
                          : "absolute right-2.5 top-2.5 rounded-full border border-[#181613]/15 bg-white/85 px-2.5 py-0.5 text-[11px] text-[#5f5950] backdrop-blur hover:text-[#181613]"
                      }
                    >
                      {asset.favorite ? ASSETS_UI_COPY.unfavoriteAction : ASSETS_UI_COPY.favoriteAction}
                    </button>
                  </div>

                  <div className="space-y-2.5 p-3.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#5f5950]">
                      <span className="truncate">{asset.folder}</span>
                      <span className="shrink-0 font-mono tabular-nums">{asset.createdAt.slice(0, 10)}</span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => requestSingleDownload(asset)}
                        className="rounded-lg border border-[#181613]/12 bg-white px-3 py-1.5 text-[11px] font-medium text-[#181613] hover:border-[#9e753b]"
                      >
                        {ASSETS_UI_COPY.downloadOriginalAction}
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDelete(asset)}
                        className="rounded-lg border border-rose-500/25 bg-rose-50 px-3 py-1.5 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-45"
                      >
                        {busy ? ASSETS_UI_COPY.deletingAction : ASSETS_UI_COPY.deleteAction}
                      </button>
                    </div>
                  </div>
                </TiltCard>
              )
            })}
          </section>
        )}
      </main>

      {/* Lightbox preview modal */}
      {previewAsset ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#181613]/55 p-4 backdrop-blur-md">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-3xl border border-[#181613]/10 bg-[#faf8f4] p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-medium text-[#5f5950]">
                {ASSETS_UI_COPY.traceFolderLabel}: {previewAsset.folder}
              </span>
              <button
                type="button"
                onClick={() => setPreviewAsset(null)}
                className="rounded-full border border-[#181613]/12 bg-white px-3.5 py-1 text-xs font-medium text-[#181613] hover:border-[#9e753b]"
              >
                {ASSETS_UI_COPY.closePreview}
              </button>
            </div>

            <img
              src={previewAsset.url}
              alt={previewAsset.id}
              className="max-h-[62vh] w-full rounded-2xl bg-[#efeae0] object-contain"
            />

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[#5f5950]">
              <div className="flex flex-wrap gap-3 font-mono">
                {previewAsset.workflowId ? (
                  <span>
                    {ASSETS_UI_COPY.traceWorkflowLabel}: {previewAsset.workflowId}
                  </span>
                ) : null}
                {previewAsset.stepId ? (
                  <span>
                    {ASSETS_UI_COPY.traceStepLabel}: {previewAsset.stepId}
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => requestSingleDownload(previewAsset)}
                className="cijing-cta rounded-xl px-4 py-2 text-xs font-semibold"
              >
                {ASSETS_UI_COPY.downloadOriginalAction}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Original download consent modal (PRD §4.4) */}
      {pendingDownload ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#181613]/55 p-4 backdrop-blur-md">
          <div className="w-full max-w-md rounded-3xl border border-[#181613]/10 bg-[#faf8f4] p-6 shadow-2xl">
            <h3 className="text-sm font-semibold text-[#181613]">{ASSETS_UI_COPY.consentModalTitle}</h3>
            <p className="cijing-inset mt-3 rounded-xl p-3.5 text-xs leading-relaxed text-[#5f5950]">
              {ASSET_MESSAGE.downloadConsentRequired}
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setPendingDownload(null)}
                className="rounded-xl border border-[#181613]/12 bg-white px-4 py-2 text-xs font-medium text-[#5f5950] hover:text-[#181613]"
              >
                {ASSETS_UI_COPY.consentCancelButton}
              </button>
              <button
                type="button"
                onClick={confirmConsentAndDownload}
                className="cijing-cta rounded-xl px-4 py-2 text-xs font-semibold"
              >
                {ASSETS_UI_COPY.consentConfirmButton}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
