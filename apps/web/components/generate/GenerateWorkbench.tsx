"use client"

import { useRouter } from "next/navigation"
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react"
import {
  ASPECT_RATIOS,
  COMPLIANCE_ITEMS,
  computeWH,
  DEFAULT_ASPECT_RATIO,
  DEFAULT_IMAGE_SIZE,
  DEFAULT_MODEL_ID,
  GENERATE_MESSAGE,
  GENERATE_UI_COPY,
  IMAGE_SIZE_OPTIONS,
  MAX_GENERATE_COUNT,
  TASK_TERMINAL,
  TEMPLATE_MESSAGE,
  type AspectRatio,
  type ImageSize,
  type PublicModelOption,
  type SessionUser,
  type TaskStatus,
} from "@moto/shared"
import { calculateGeneratePoints, type PublicGenerateTemplate } from "@moto/domain"
import { WorkspaceHeader } from "@/components/workspace/WorkspaceHeader"
import { PorcelainBackdrop } from "@/components/ui/PorcelainBackdrop"
import {
  CheckIcon,
  ChevronDownIcon,
  ColumnsCompareIcon,
  DownloadIcon,
  ExternalLinkIcon,
  ImageIcon,
  LinkIcon,
  LoaderIcon,
  ShieldCheckIcon,
  SlidersIcon,
  SparklesIcon,
  UploadCloudIcon,
  XIcon,
} from "@/components/ui/Icons"
import { ImageCompareSlider } from "@/components/ui/ImageCompareSlider"
import { getGenerateSubmission } from "@/lib/generate-idempotency"
import { TaskStatusStepper } from "./TaskStatusStepper"

const TEMPLATE_TONES: readonly (readonly [string, string])[] = [
  ["rgba(56, 189, 248, 0.22)", "rgba(15, 23, 42, 0.85)"],
  ["rgba(226, 185, 121, 0.22)", "rgba(23, 21, 20, 0.85)"],
  ["rgba(52, 211, 153, 0.2)", "rgba(15, 25, 24, 0.85)"],
  ["rgba(148, 163, 184, 0.22)", "rgba(17, 22, 33, 0.85)"],
  ["rgba(96, 165, 250, 0.22)", "rgba(15, 22, 38, 0.85)"],
  ["rgba(192, 132, 252, 0.18)", "rgba(22, 18, 34, 0.85)"],
]

export interface ClientTaskItem {
  id: string
  status: TaskStatus
  modelId: string
  routeId: string
  prompt: string | null
  aspectRatio: string | null
  imageSize: string | null
  generateCount: number
  pointsReserved: number
  pointsCharged: number
  errorCode: string | null
  createdAt: string
  results: { id: string; url: string; favorite: boolean }[]
}

interface GenerateWorkbenchProps {
  initialUser: SessionUser | null
  initialModels: PublicModelOption[]
  initialTasks: ClientTaskItem[]
  initialTemplates: PublicGenerateTemplate[]
}

const COMPLIANCE_STORAGE_KEY = "moto_generate_compliance_ok"
const COUNTS = [1, 2, 3, 4] as const

const SESSION_REDIRECT_CODES: Record<string, string> = {
  SESSION_SUPERSEDED: "superseded",
  SESSION_EXPIRED: "expired",
  ACCOUNT_DISABLED: "disabled",
  UNAUTHENTICATED: "missing_cookie",
}

function isTerminal(status: string): boolean {
  return (TASK_TERMINAL as readonly string[]).includes(status)
}

function ratioPreviewSize(ratio: AspectRatio): { width: number; height: number } {
  const [aRaw, bRaw] = ratio.split(":")
  const a = Number(aRaw) || 1
  const b = Number(bRaw) || 1
  if (a >= b) return { width: 16, height: Math.max(7, Math.round((16 * b) / a)) }
  return { width: Math.max(7, Math.round((16 * a) / b)), height: 16 }
}

export function GenerateWorkbench({
  initialUser,
  initialModels,
  initialTasks,
  initialTemplates,
}: GenerateWorkbenchProps) {
  const router = useRouter()
  const [models] = useState<PublicModelOption[]>(initialModels)
  const [pointsBalance, setPointsBalance] = useState<number>(initialUser?.pointsBalance ?? 0)
  const [tasks, setTasks] = useState<ClientTaskItem[]>(initialTasks)

  const defaultModel = models.find((m) => m.id === DEFAULT_MODEL_ID) ?? models[0]
  const [modelId, setModelId] = useState<string>(defaultModel?.id ?? DEFAULT_MODEL_ID)
  const [routeId, setRouteId] = useState<string>(defaultModel?.routes[0]?.id ?? "")
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(
    defaultModel?.defaultAspectRatio ?? DEFAULT_ASPECT_RATIO,
  )
  const [imageSize, setImageSize] = useState<ImageSize>(
    defaultModel?.defaultImageSize ?? DEFAULT_IMAGE_SIZE,
  )
  const [generateCount, setGenerateCount] = useState<number>(1)
  const [referenceUrls, setReferenceUrls] = useState<string[]>([])
  const [refInput, setRefInput] = useState<string>("")
  const [showUrlInput, setShowUrlInput] = useState<boolean>(false)
  const [uploadingRef, setUploadingRef] = useState<boolean>(false)
  const [dragOver, setDragOver] = useState<boolean>(false)

  const [templateId, setTemplateId] = useState("")
  const [candidateIds, setCandidateIds] = useState<string[]>([])
  const [prompt, setPrompt] = useState<string>("")
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false)
  const [complianceConsent, setComplianceConsent] = useState<boolean>(false)
  const [showClauses, setShowClauses] = useState<boolean>(false)
  const [submitting, setSubmitting] = useState<boolean>(false)
  const [errorText, setErrorText] = useState<string | null>(null)

  const [activeTaskId, setActiveTaskId] = useState<string | null>(initialTasks[0]?.id ?? null)
  const [activeImageIdx, setActiveImageIdx] = useState<number>(0)
  const [viewMode, setViewMode] = useState<"single" | "compare">("single")

  const pendingSubmission = useRef<ReturnType<typeof getGenerateSubmission> | null>(null)
  const submitInFlight = useRef(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    try {
      if (window.sessionStorage.getItem(COMPLIANCE_STORAGE_KEY) === "1") {
        setComplianceConsent(true)
        setShowClauses(false)
      }
    } catch {
      // ignore storage restrictions
    }
  }, [])

  const selectedModel = useMemo(
    () => models.find((m) => m.id === modelId) ?? models[0],
    [models, modelId],
  )
  const selectedRoute = useMemo(
    () => selectedModel?.routes.find((r) => r.id === routeId) ?? selectedModel?.routes[0],
    [selectedModel, routeId],
  )

  const selectedTemplate = initialTemplates.find((template) => template.id === templateId)
  const templateModelUnavailable =
    selectedTemplate?.lockModel && selectedModel?.id !== selectedTemplate.recommendedModel
  const allowUserPrompt = selectedTemplate?.allowUserPromptInput ?? true
  const routeMaxRef = selectedRoute?.maxRef ?? 6
  const templateSlots = selectedTemplate?.referenceImageSlots ?? 0
  const maxRef = templateSlots > 0 ? Math.min(templateSlots, routeMaxRef) : routeMaxRef
  const requiredRef = Math.max(
    selectedTemplate?.requiredReferenceImages ?? 0,
    selectedTemplate?.requiresReferenceImage ? 1 : 0,
  )
  const referenceIssue =
    referenceUrls.length < requiredRef
      ? TEMPLATE_MESSAGE.requiredReferences(requiredRef)
      : selectedTemplate && referenceUrls.length > maxRef
        ? TEMPLATE_MESSAGE.tooManyReferences(maxRef)
        : null
  const estimatedPoints = selectedRoute
    ? calculateGeneratePoints(selectedRoute, imageSize, generateCount)
    : 0
  const dimensions = useMemo(() => computeWH(aspectRatio, imageSize), [aspectRatio, imageSize])

  const activeTask = useMemo(
    () => tasks.find((t) => t.id === activeTaskId) ?? tasks[0] ?? null,
    [tasks, activeTaskId],
  )

  const activeImage = activeTask?.results[activeImageIdx] ?? activeTask?.results[0] ?? null
  const compareBeforeUrl = referenceUrls[0] ?? null
  const canCompare = Boolean(compareBeforeUrl && activeImage?.url)

  const activeTaskIds = useMemo(
    () => tasks.filter((t) => !isTerminal(t.status)).map((t) => t.id),
    [tasks],
  )

  useEffect(() => {
    if (activeTaskIds.length === 0) return
    let cancelled = false

    const poll = async () => {
      let anyBecameTerminal = false
      for (const id of activeTaskIds) {
        try {
          const res = await fetch(`/api/tasks/${encodeURIComponent(id)}`, { cache: "no-store" })
          if (res.status === 401 || res.status === 403) {
            const errBody = (await res.json().catch(() => ({}))) as { code?: string }
            const reason = errBody.code ? SESSION_REDIRECT_CODES[errBody.code] : undefined
            if (reason) {
              setTimeout(() => router.push(`/login?next=%2Fgenerate&reason=${reason}`), 1200)
            }
            return
          }
          if (!res.ok) continue
          const data = (await res.json()) as { task?: ClientTaskItem }
          if (!data.task || cancelled) continue
          if (isTerminal(data.task.status)) anyBecameTerminal = true
          setTasks((prev) => prev.map((item) => (item.id === id ? data.task! : item)))
        } catch {
          // transient poll failure
        }
      }
      if (anyBecameTerminal && !cancelled) {
        const boot = await fetch("/api/bootstrap?view=minimal", { cache: "no-store" })
          .then((r) => (r.ok ? (r.json() as Promise<{ currentUser?: SessionUser | null }>) : null))
          .catch(() => null)
        if (boot?.currentUser && !cancelled) {
          setPointsBalance(boot.currentUser.pointsBalance)
        }
      }
    }

    const timer = setInterval(() => void poll(), 2000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [activeTaskIds, router])

  function handleSelectModel(nextModel: PublicModelOption) {
    setModelId(nextModel.id)
    setRouteId(nextModel.routes[0]?.id ?? "")
    if (!selectedTemplate?.lockAspectRatio) setAspectRatio(nextModel.defaultAspectRatio)
    if (!selectedTemplate?.lockImageSize) setImageSize(nextModel.defaultImageSize)
    const nextMaxRef = nextModel.routes[0]?.maxRef ?? 6
    if (referenceUrls.length > nextMaxRef) {
      setReferenceUrls((prev) => prev.slice(0, nextMaxRef))
    }
  }

  function handleSelectTemplate(nextId: string) {
    setTemplateId(nextId)
    setCandidateIds([])
    setErrorText(null)
    const template = initialTemplates.find((item) => item.id === nextId)
    if (!template) return

    const recommendedModel = models.find((item) => item.id === template.recommendedModel)
    if (recommendedModel && recommendedModel.id !== selectedModel?.id) {
      setModelId(recommendedModel.id)
      setRouteId(recommendedModel.routes[0]?.id ?? "")
    }
    const ratio = ASPECT_RATIOS.find((option) => option === template.recommendedAspectRatio)
    const size = IMAGE_SIZE_OPTIONS.find((option) => option.id === template.recommendedImageSize)
    if (ratio) setAspectRatio(ratio)
    if (size) setImageSize(size.id)
  }

  function handleAddReference() {
    setErrorText(null)
    const trimmed = refInput.trim()
    if (!trimmed) return
    if (referenceUrls.length >= maxRef) {
      setErrorText(GENERATE_MESSAGE.refLimitExceeded)
      return
    }
    try {
      const parsed = new URL(trimmed)
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("bad_proto")
      setReferenceUrls((prev) => [...prev, parsed.toString()])
      setRefInput("")
    } catch {
      setErrorText(GENERATE_MESSAGE.invalidRefUrl)
    }
  }

  async function uploadReferenceFiles(files: FileList | File[]) {
    const list = Array.from(files)
    if (list.length === 0) return
    setErrorText(null)
    const remaining = maxRef - referenceUrls.length
    if (remaining <= 0) {
      setErrorText(GENERATE_MESSAGE.refLimitExceeded)
      return
    }
    const targets = list.slice(0, remaining)
    setUploadingRef(true)
    try {
      const uploaded: string[] = []
      for (const file of targets) {
        const form = new FormData()
        form.append("file", file)
        const res = await fetch("/api/upload", { method: "POST", body: form })
        const data = (await res.json().catch(() => ({}))) as { error?: string; url?: string }
        if (!res.ok || !data.url) {
          setErrorText(data.error ?? GENERATE_UI_COPY.uploadRefFailed)
          break
        }
        const absoluteUrl = new URL(data.url, window.location.origin).toString()
        uploaded.push(absoluteUrl)
      }
      if (uploaded.length > 0) {
        setReferenceUrls((prev) => [...prev, ...uploaded].slice(0, maxRef))
      }
    } catch {
      setErrorText(GENERATE_UI_COPY.uploadRefFailed)
    } finally {
      setUploadingRef(false)
      if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    if (e.target.files) {
      void uploadReferenceFiles(e.target.files)
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragOver(false)
    if (e.dataTransfer.files?.length) {
      void uploadReferenceFiles(e.dataTransfer.files)
    }
  }

  function handleToggleCompliance(checked: boolean) {
    setComplianceConsent(checked)
    try {
      if (checked) window.sessionStorage.setItem(COMPLIANCE_STORAGE_KEY, "1")
      else window.sessionStorage.removeItem(COMPLIANCE_STORAGE_KEY)
    } catch {
      // ignore storage errors
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (submitInFlight.current) return
    setErrorText(null)

    if (!selectedTemplate && !prompt.trim()) {
      setErrorText(GENERATE_MESSAGE.promptRequired)
      return
    }
    if (referenceIssue || templateModelUnavailable) return
    if (!selectedModel || !selectedRoute) {
      setErrorText(GENERATE_MESSAGE.invalidModelOrRoute)
      return
    }
    if (!complianceConsent) {
      setErrorText(GENERATE_MESSAGE.complianceRequired)
      setShowClauses(true)
      return
    }

    const payload = {
      canvasId: null,
      prompt: allowUserPrompt ? prompt.trim() : "",
      referenceUrls,
      templateId: selectedTemplate?.id ?? null,
      templateCandidatePromptIds:
        selectedTemplate?.prompts
          .filter((candidate) => selectedTemplate.prompts.length === 1 || candidateIds.includes(candidate.id))
          .map((candidate) => candidate.id) ?? [],
      model: selectedModel.id,
      modelRouteId: selectedRoute.id,
      aspectRatio,
      imageSize,
      generateCount: Math.min(MAX_GENERATE_COUNT, Math.max(1, generateCount)),
      camera: null,
      complianceConsent: true,
    }

    submitInFlight.current = true
    setSubmitting(true)
    try {
      const submission = getGenerateSubmission(pendingSubmission.current, payload)
      pendingSubmission.current = submission
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...payload, idemKey: submission.idemKey }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        error?: string
        code?: string
        task?: ClientTaskItem
        pointsBalance?: number
      }
      if (!res.ok) {
        if (res.status === 500 && data.code === "INTERNAL" && data.error === GENERATE_MESSAGE.submitFailed) {
          pendingSubmission.current = null
        }
        setErrorText(data.error ?? GENERATE_MESSAGE.submitFailed)
        const reason = data.code ? SESSION_REDIRECT_CODES[data.code] : undefined
        if (reason) {
          setTimeout(() => router.push(`/login?next=%2Fgenerate&reason=${reason}`), 1200)
        }
        return
      }
      const task = data.task
      if (!task?.id) {
        setErrorText(GENERATE_MESSAGE.submitFailed)
        return
      }
      pendingSubmission.current = null
      setTasks((prev) => [task, ...prev.filter((t) => t.id !== task.id)])
      setActiveTaskId(task.id)
      setActiveImageIdx(0)
      if (typeof data.pointsBalance === "number") {
        setPointsBalance(data.pointsBalance)
      }
    } catch {
      setErrorText(GENERATE_MESSAGE.submitFailed)
    } finally {
      submitInFlight.current = false
      setSubmitting(false)
    }
  }

  return (
    <div className="relative isolate flex min-h-screen flex-col bg-[#07090E] text-[#F8FAFC]">
      <PorcelainBackdrop intensity="subtle" />
      <WorkspaceHeader user={initialUser} pointsBalance={pointsBalance} />

      <div className="relative z-10 mx-auto grid w-full max-w-[1600px] flex-1 gap-5 px-4 py-4 sm:px-6 lg:grid-cols-[364px_minmax(0,1fr)]">
        {/* 左侧：悬浮通透毛玻璃控制坞 */}
        <aside className="cijing-glass flex flex-col overflow-hidden rounded-2xl lg:h-[calc(100vh-88px)]">
          <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
            <div className="cijing-scroll flex-1 space-y-5 overflow-y-auto px-5 py-5">
              {errorText ? (
                <div
                  role="alert"
                  className="rounded-xl border border-[#F87171]/30 bg-[#F87171]/10 px-3.5 py-2.5 text-xs leading-5 text-[#FCA5A5]"
                >
                  {errorText}
                </div>
              ) : null}

              {/* 1. 场景模板选择 */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-medium text-white">{GENERATE_UI_COPY.sectionTemplate}</h2>
                  <span className="rounded-md border border-[#38BDF8]/25 bg-[#38BDF8]/10 px-2 py-0.5 text-[11px] font-medium text-[#7DD3FC]">
                    {selectedTemplate &&
                    (selectedTemplate.lockModel ||
                      selectedTemplate.lockAspectRatio ||
                      selectedTemplate.lockImageSize)
                      ? GENERATE_UI_COPY.templateLockedBadge
                      : GENERATE_UI_COPY.templateCustomBadge}
                  </span>
                </div>

                {initialTemplates.length > 0 ? (
                  <div className="cijing-scroll grid max-h-[244px] grid-cols-2 gap-2 overflow-y-auto pr-0.5">
                    <button
                      type="button"
                      aria-pressed={templateId === ""}
                      onClick={() => handleSelectTemplate("")}
                      className={
                        templateId === ""
                          ? "group relative cursor-pointer rounded-xl border border-[#38BDF8]/70 bg-[#38BDF8]/10 p-2 text-left shadow-[0_0_18px_rgba(56,189,248,0.16)] transition"
                          : "group relative cursor-pointer rounded-xl border border-white/10 bg-white/[0.03] p-2 text-left transition hover:border-white/20 hover:bg-white/[0.06]"
                      }
                    >
                      <div
                        className="mb-2 flex h-12 w-full items-center justify-center rounded-lg border border-white/10"
                        style={{ background: "linear-gradient(135deg, rgba(148,163,184,0.18), rgba(15,23,42,0.85))" }}
                      >
                        <SparklesIcon size={16} className="text-[#94A3B8]" />
                      </div>
                      {templateId === "" ? (
                        <span className="absolute right-3 top-3 flex h-4 w-4 items-center justify-center rounded-full bg-[#38BDF8] text-[#06101C]">
                          <CheckIcon size={11} />
                        </span>
                      ) : null}
                      <p className="truncate text-xs font-medium text-white">
                        {GENERATE_UI_COPY.templateFreeOption}
                      </p>
                      <p className="mt-0.5 line-clamp-1 text-[11px] text-[#94A3B8]">
                        {GENERATE_UI_COPY.templateCustomBadge}
                      </p>
                    </button>

                    {initialTemplates.map((template, idx) => {
                      const active = template.id === templateId
                      const tone = TEMPLATE_TONES[idx % TEMPLATE_TONES.length]!
                      return (
                        <button
                          key={template.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => handleSelectTemplate(template.id)}
                          className={
                            active
                              ? "group relative cursor-pointer rounded-xl border border-[#38BDF8]/70 bg-[#38BDF8]/10 p-2 text-left shadow-[0_0_18px_rgba(56,189,248,0.16)] transition"
                              : "group relative cursor-pointer rounded-xl border border-white/10 bg-white/[0.03] p-2 text-left transition hover:border-white/20 hover:bg-white/[0.06]"
                          }
                        >
                          <div
                            className="mb-2 flex h-12 w-full items-end justify-between rounded-lg border border-white/10 p-1.5"
                            style={{ background: `linear-gradient(135deg, ${tone[0]} 0%, ${tone[1]} 100%)` }}
                          >
                            <span className="rounded bg-[#07090E]/70 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#CBD5E1] backdrop-blur-sm">
                              {template.recommendedAspectRatio}
                            </span>
                          </div>
                          {active ? (
                            <span className="absolute right-3 top-3 flex h-4 w-4 items-center justify-center rounded-full bg-[#38BDF8] text-[#06101C]">
                              <CheckIcon size={11} />
                            </span>
                          ) : null}
                          <p className="truncate text-xs font-medium text-white">{template.name}</p>
                          {template.summary ? (
                            <p className="mt-0.5 line-clamp-1 text-[11px] text-[#94A3B8]">{template.summary}</p>
                          ) : null}
                        </button>
                      )
                    })}
                  </div>
                ) : (
                  <p className="cijing-inset rounded-xl px-3 py-2.5 text-xs text-[#94A3B8]">
                    {GENERATE_UI_COPY.templateEmptyHint}
                  </p>
                )}

                {selectedTemplate?.summary ? (
                  <p className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs leading-5 text-[#CBD5E1]">
                    {selectedTemplate.summary}
                  </p>
                ) : null}

                {selectedTemplate && selectedTemplate.prompts.length > 1 ? (
                  <fieldset className="flex flex-wrap gap-1.5 pt-1">
                    <legend className="mb-1.5 text-xs font-medium text-[#94A3B8]">
                      {GENERATE_UI_COPY.templateCandidates}
                    </legend>
                    {selectedTemplate.prompts.map((candidate) => {
                      const checked = candidateIds.includes(candidate.id)
                      return (
                        <label
                          key={candidate.id}
                          className={
                            checked
                              ? "flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#38BDF8]/60 bg-[#38BDF8]/15 px-2.5 py-1 text-xs text-[#BAE6FD] transition"
                              : "flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 text-xs text-[#94A3B8] transition hover:border-white/20 hover:text-white"
                          }
                        >
                          <input
                            type="checkbox"
                            className="sr-only"
                            checked={checked}
                            onChange={(e) => {
                              const nextChecked = e.target.checked
                              setCandidateIds((ids) =>
                                nextChecked ? [...ids, candidate.id] : ids.filter((id) => id !== candidate.id),
                              )
                            }}
                          />
                          <span>{candidate.label}</span>
                        </label>
                      )
                    })}
                  </fieldset>
                ) : null}

                {templateModelUnavailable ? (
                  <p role="status" className="text-xs font-medium text-[#FDE68A]">
                    {GENERATE_UI_COPY.templateModelUnavailable}
                  </p>
                ) : null}
              </section>

              {/* 2. 素人参考图拖拽上传 */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-medium text-white">{GENERATE_UI_COPY.uploadRefTitle}</h2>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setShowUrlInput((v) => !v)}
                      className="inline-flex cursor-pointer items-center gap-1 text-xs text-[#94A3B8] transition hover:text-[#7DD3FC]"
                    >
                      <LinkIcon size={12} />
                      <span>{GENERATE_UI_COPY.pasteUrlToggle}</span>
                    </button>
                    <span className="font-mono text-xs tabular-nums text-[#64748B]">
                      {referenceUrls.length}/{maxRef}
                    </span>
                  </div>
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault()
                    setDragOver(true)
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={handleDrop}
                  onClick={() => {
                    if (!uploadingRef && referenceUrls.length < maxRef) {
                      fileInputRef.current?.click()
                    }
                  }}
                  className={
                    dragOver
                      ? "flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#38BDF8] bg-[#38BDF8]/10 px-4 py-4 text-center transition"
                      : "flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/15 bg-white/[0.03] px-4 py-4 text-center transition hover:border-[#38BDF8]/50 hover:bg-white/[0.05]"
                  }
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple={maxRef > 1}
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  {uploadingRef ? (
                    <div className="flex items-center gap-2 text-xs text-[#CBD5E1]">
                      <LoaderIcon size={15} className="text-[#38BDF8]" />
                      <span>{GENERATE_UI_COPY.uploadRefBusy}</span>
                    </div>
                  ) : (
                    <>
                      <UploadCloudIcon size={18} className="text-[#7DD3FC]" />
                      <p className="text-xs font-medium text-[#E2E8F0]">
                        {GENERATE_UI_COPY.uploadRefTitle}
                      </p>
                      <p className="text-[11px] text-[#64748B]">{GENERATE_UI_COPY.uploadRefHint}</p>
                    </>
                  )}
                </div>

                {showUrlInput ? (
                  <div className="flex gap-1.5">
                    <input
                      value={refInput}
                      onChange={(e) => setRefInput(e.target.value)}
                      placeholder={GENERATE_UI_COPY.refUrlPlaceholder}
                      className="cijing-inset min-w-0 flex-1 rounded-lg px-3 py-2 text-xs text-white outline-none transition placeholder:text-[#64748B] focus:border-[#38BDF8]/60"
                    />
                    <button
                      type="button"
                      onClick={handleAddReference}
                      disabled={referenceUrls.length >= maxRef}
                      className="cursor-pointer rounded-lg border border-white/15 bg-white/[0.06] px-3 py-2 text-xs font-medium text-white transition hover:bg-white/[0.12] disabled:opacity-40"
                    >
                      {GENERATE_UI_COPY.addRefButton}
                    </button>
                  </div>
                ) : null}

                {referenceIssue ? (
                  <p role="status" className="text-xs font-medium text-[#FDE68A]">
                    {referenceIssue}
                  </p>
                ) : null}

                {referenceUrls.length > 0 ? (
                  <div className="grid grid-cols-4 gap-2">
                    {referenceUrls.map((url, idx) => (
                      <div
                        key={`${url}-${idx}`}
                        className="group relative aspect-square overflow-hidden rounded-lg border border-white/15 bg-[#0F141E]"
                      >
                        <img src={url} alt={`${GENERATE_UI_COPY.sectionRefs} ${idx + 1}`} className="h-full w-full object-cover" />
                        <button
                          type="button"
                          aria-label={GENERATE_UI_COPY.removeRefButton}
                          onClick={(e) => {
                            e.stopPropagation()
                            setReferenceUrls((prev) => prev.filter((_, i) => i !== idx))
                          }}
                          className="absolute right-1 top-1 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full bg-[#07090E]/80 text-white backdrop-blur-sm transition hover:bg-[#07090E]"
                        >
                          <XIcon size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>

              {/* 3. 画面提示词 */}
              <section className="space-y-2">
                <h2 className="text-sm font-medium text-white">{GENERATE_UI_COPY.sectionPrompt}</h2>
                <textarea
                  aria-label={GENERATE_UI_COPY.sectionPrompt}
                  rows={3}
                  value={allowUserPrompt ? prompt : ""}
                  disabled={!allowUserPrompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder={
                    allowUserPrompt
                      ? selectedTemplate?.promptPlaceholder || GENERATE_UI_COPY.promptPlaceholder
                      : TEMPLATE_MESSAGE.userPromptNotAllowed
                  }
                  className="cijing-inset w-full resize-none rounded-xl px-3.5 py-2.5 text-sm leading-6 text-white outline-none transition placeholder:text-[#64748B] focus:border-[#38BDF8]/60 focus:bg-white/[0.05] disabled:cursor-not-allowed disabled:opacity-45"
                />
              </section>

              {/* 4. 高级参数折叠区 */}
              <section className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.03]">
                <button
                  type="button"
                  aria-expanded={advancedOpen}
                  onClick={() => setAdvancedOpen((v) => !v)}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-3 text-left transition hover:bg-white/[0.03]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <SlidersIcon size={14} className="shrink-0 text-[#7DD3FC]" />
                    <span className="text-xs font-medium text-white">
                      {GENERATE_UI_COPY.advancedParamsLabel}
                    </span>
                    <span className="truncate font-mono text-[11px] text-[#94A3B8]">
                      {selectedModel?.label ?? modelId} · {aspectRatio} · {imageSize} · {generateCount}
                      {GENERATE_UI_COPY.countUnit}
                    </span>
                  </span>
                  <ChevronDownIcon
                    size={15}
                    className={`shrink-0 text-[#94A3B8] transition-transform duration-150 ${advancedOpen ? "rotate-180" : ""}`}
                  />
                </button>

                {advancedOpen ? (
                  <div className="space-y-4 border-t border-white/10 bg-[#0A0E16]/75 px-3.5 py-4">
                    {/* 模型选择 */}
                    <div className="space-y-2">
                      <h3 className="text-xs font-medium text-[#94A3B8]">{GENERATE_UI_COPY.sectionModel}</h3>
                      <fieldset
                        disabled={selectedTemplate?.lockModel}
                        aria-label={GENERATE_UI_COPY.sectionModel}
                        className="grid grid-cols-2 gap-1.5 disabled:opacity-50"
                      >
                        {models.map((m) => {
                          const active = m.id === selectedModel?.id
                          const firstRoute = m.routes[0]
                          const unitPts = firstRoute ? firstRoute.priceOverride[imageSize] ?? firstRoute.pricePoints : 0
                          return (
                            <button
                              key={m.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => handleSelectModel(m)}
                              className={
                                active
                                  ? "cursor-pointer rounded-lg border border-[#38BDF8]/65 bg-[#38BDF8]/12 p-2.5 text-left transition"
                                  : "cursor-pointer rounded-lg border border-white/10 bg-white/[0.03] p-2.5 text-left transition hover:border-white/20"
                              }
                            >
                              <p className="truncate text-xs font-medium text-white">{m.label}</p>
                              <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[#E2B979]">
                                {unitPts} {GENERATE_UI_COPY.pointsPerImageUnit}
                              </p>
                            </button>
                          )
                        })}
                      </fieldset>
                    </div>

                    {/* 执行线路 */}
                    {selectedModel && selectedModel.routes.length > 1 ? (
                      <div className="space-y-1.5">
                        <h3 className="text-xs font-medium text-[#94A3B8]">{GENERATE_UI_COPY.sectionRoute}</h3>
                        <div className="flex flex-wrap gap-1.5">
                          {selectedModel.routes.map((r) => {
                            const active = r.id === selectedRoute?.id
                            return (
                              <button
                                key={r.id}
                                type="button"
                                onClick={() => setRouteId(r.id)}
                                className={
                                  active
                                    ? "cursor-pointer rounded-lg border border-[#38BDF8]/65 bg-[#38BDF8]/15 px-2.5 py-1 text-xs font-medium text-[#BAE6FD]"
                                    : "cursor-pointer rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 text-xs text-[#94A3B8] hover:border-white/20 hover:text-white"
                                }
                              >
                                {r.label}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    ) : null}

                    {/* 画幅比例 */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-medium text-[#94A3B8]">{GENERATE_UI_COPY.sectionRatio}</h3>
                        <span className="font-mono text-[11px] tabular-nums text-[#64748B]">
                          {dimensions.w} × {dimensions.h}
                        </span>
                      </div>
                      <fieldset
                        disabled={selectedTemplate?.lockAspectRatio}
                        aria-label={GENERATE_UI_COPY.sectionRatio}
                        className="grid grid-cols-5 gap-1.5 disabled:opacity-50"
                      >
                        {ASPECT_RATIOS.map((r) => {
                          const active = r === aspectRatio
                          const box = ratioPreviewSize(r)
                          return (
                            <button
                              key={r}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setAspectRatio(r)}
                              className={
                                active
                                  ? "flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-[#38BDF8]/65 bg-[#38BDF8]/12 py-1.5 text-[11px] font-medium tabular-nums text-[#BAE6FD]"
                                  : "flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-white/10 bg-white/[0.03] py-1.5 text-[11px] tabular-nums text-[#94A3B8] hover:border-white/20 hover:text-white"
                              }
                            >
                              <span
                                className={active ? "rounded-[2px] border border-[#7DD3FC]" : "rounded-[2px] border border-[#64748B]"}
                                style={{ width: box.width, height: box.height }}
                              />
                              <span>{r}</span>
                            </button>
                          )
                        })}
                      </fieldset>
                    </div>

                    {/* 输出尺寸 + 张数 */}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <h3 className="text-xs font-medium text-[#94A3B8]">{GENERATE_UI_COPY.sectionSize}</h3>
                        <fieldset
                          disabled={selectedTemplate?.lockImageSize}
                          aria-label={GENERATE_UI_COPY.sectionSize}
                          className="grid grid-cols-3 gap-1 disabled:opacity-50"
                        >
                          {IMAGE_SIZE_OPTIONS.map((opt) => {
                            const active = opt.id === imageSize
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setImageSize(opt.id)}
                                className={
                                  active
                                    ? "cursor-pointer rounded-lg border border-[#38BDF8]/65 bg-[#38BDF8]/15 py-1.5 text-xs font-medium text-[#BAE6FD]"
                                    : "cursor-pointer rounded-lg border border-white/10 bg-white/[0.03] py-1.5 text-xs text-[#94A3B8] hover:border-white/20"
                                }
                              >
                                {opt.label}
                              </button>
                            )
                          })}
                        </fieldset>
                      </div>

                      <div className="space-y-1.5">
                        <h3 className="text-xs font-medium text-[#94A3B8]">{GENERATE_UI_COPY.sectionCount}</h3>
                        <div className="grid grid-cols-4 gap-1">
                          {COUNTS.map((n) => {
                            const active = n === generateCount
                            return (
                              <button
                                key={n}
                                type="button"
                                onClick={() => setGenerateCount(n)}
                                className={
                                  active
                                    ? "cursor-pointer rounded-lg border border-[#38BDF8]/65 bg-[#38BDF8]/15 py-1.5 text-xs font-medium tabular-nums text-[#BAE6FD]"
                                    : "cursor-pointer rounded-lg border border-white/10 bg-white/[0.03] py-1.5 text-xs tabular-nums text-[#94A3B8] hover:border-white/20"
                                }
                              >
                                {n}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : null}
              </section>

              {/* 5. 合规确认 */}
              <section className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[#E2E8F0]">
                    <input
                      type="checkbox"
                      checked={complianceConsent}
                      onChange={(e) => handleToggleCompliance(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[#38BDF8]"
                    />
                    <span className="line-clamp-1">
                      {complianceConsent ? GENERATE_UI_COPY.complianceReady : GENERATE_UI_COPY.compliancePending}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowClauses((v) => !v)}
                    className="shrink-0 cursor-pointer text-xs font-medium text-[#7DD3FC] hover:underline"
                  >
                    {showClauses ? GENERATE_UI_COPY.complianceCollapse : GENERATE_UI_COPY.complianceExpand}
                  </button>
                </div>

                {showClauses ? (
                  <ol className="mt-2.5 list-decimal space-y-1.5 border-t border-white/10 pl-4 pt-2.5 text-xs leading-5 text-[#94A3B8]">
                    {COMPLIANCE_ITEMS.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ol>
                ) : null}
              </section>
            </div>

            {/* Sticky 底部冷光玻璃主按钮 */}
            <div className="border-t border-white/10 bg-[#0B0F17]/60 px-5 py-4 backdrop-blur-md">
              <button
                type="submit"
                disabled={submitting || Boolean(referenceIssue) || templateModelUnavailable}
                className="cijing-cta flex h-11 w-full cursor-pointer items-center justify-between rounded-xl px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-45"
              >
                <span className="inline-flex items-center gap-2">
                  {submitting ? <LoaderIcon size={15} /> : <SparklesIcon size={15} />}
                  <span>{submitting ? GENERATE_UI_COPY.submitBusy : GENERATE_UI_COPY.submitIdle}</span>
                </span>
                <span className="font-mono text-xs font-semibold tabular-nums text-[#06101C]/85">
                  {estimatedPoints} {GENERATE_UI_COPY.pointsUnit}
                </span>
              </button>
            </div>
          </form>
        </aside>

        {/* 右侧：沉浸式大画布 + 底部悬浮毛玻璃胶片条 */}
        <main className="flex min-w-0 flex-col justify-between py-1 lg:h-[calc(100vh-88px)] lg:overflow-y-auto">
          {/* 顶部悬浮毛玻璃轻工具栏 */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="cijing-glass inline-flex items-center rounded-xl p-1 text-xs">
              <button
                type="button"
                onClick={() => setViewMode("single")}
                className={
                  viewMode === "single"
                    ? "cursor-pointer rounded-lg bg-white/15 px-3 py-1.5 font-medium text-white shadow-sm"
                    : "cursor-pointer rounded-lg px-3 py-1.5 text-[#94A3B8] transition hover:text-white"
                }
              >
                {GENERATE_UI_COPY.canvasSingleView}
              </button>
              <button
                type="button"
                onClick={() => setViewMode("compare")}
                disabled={!canCompare}
                title={canCompare ? undefined : GENERATE_UI_COPY.canvasCompareNeedRef}
                className={
                  viewMode === "compare" && canCompare
                    ? "inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#38BDF8]/20 px-3 py-1.5 font-medium text-[#BAE6FD]"
                    : "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-[#94A3B8] transition hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                }
              >
                <ColumnsCompareIcon size={13} />
                <span>{GENERATE_UI_COPY.canvasCompareView}</span>
              </button>
            </div>

            <div className="flex items-center gap-2 text-xs">
              {activeTask ? (
                <div className="cijing-glass hidden items-center gap-1.5 rounded-xl px-3 py-1.5 text-[#94A3B8] sm:flex">
                  <span className="font-mono text-[#7DD3FC]">#{activeTask.id.slice(0, 6)}</span>
                  <span className="text-white/15">·</span>
                  <span>{activeTask.modelId}</span>
                  {activeTask.aspectRatio ? (
                    <>
                      <span className="text-white/15">·</span>
                      <span className="font-mono tabular-nums">{activeTask.aspectRatio}</span>
                    </>
                  ) : null}
                  {activeTask.imageSize ? (
                    <>
                      <span className="text-white/15">·</span>
                      <span>{activeTask.imageSize}</span>
                    </>
                  ) : null}
                </div>
              ) : (
                <span className="cijing-glass inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[#CBD5E1]">
                  <ShieldCheckIcon size={14} className="text-[#34D399]" />
                  <span>{GENERATE_UI_COPY.studioComplianceBadge}</span>
                </span>
              )}

              {activeImage ? (
                <a
                  href={activeImage.url}
                  target="_blank"
                  rel="noreferrer"
                  className="cijing-glass inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 font-medium text-white transition hover:border-[#38BDF8]/40 hover:text-[#BAE6FD]"
                >
                  <ExternalLinkIcon size={13} />
                  <span>{GENERATE_UI_COPY.openOriginal}</span>
                </a>
              ) : null}
            </div>
          </div>

          {/* 中央主舞台 */}
          <div className="flex flex-1 flex-col items-center justify-center py-2">
            {!activeTask ? (
              <div className="cijing-glass flex w-full max-w-xl flex-col items-center justify-center rounded-2xl border-dashed border-white/15 px-8 py-20 text-center">
                <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-[#7DD3FC]">
                  <ImageIcon size={22} />
                </div>
                <p className="text-base font-medium text-white">{GENERATE_UI_COPY.emptyResultsTitle}</p>
                <p className="mt-2 max-w-md text-xs leading-6 text-[#94A3B8]">
                  {GENERATE_UI_COPY.emptyResultsDesc}
                </p>
              </div>
            ) : activeImage ? (
              <div className="w-full space-y-4">
                {viewMode === "compare" && canCompare && compareBeforeUrl ? (
                  <ImageCompareSlider
                    beforeUrl={compareBeforeUrl}
                    afterUrl={activeImage.url}
                    beforeLabel={GENERATE_UI_COPY.canvasBeforeLabel}
                    afterLabel={GENERATE_UI_COPY.canvasAfterLabel}
                    alt={activeTask.prompt ?? activeImage.id}
                  />
                ) : (
                  <div className="relative mx-auto flex max-h-[62vh] w-full max-w-[520px] items-center justify-center overflow-hidden rounded-2xl border border-white/15 bg-[#0F141E]/85 shadow-[0_24px_64px_rgba(0,0,0,0.55)]">
                    <img
                      src={activeImage.url}
                      alt={activeTask.prompt ?? activeImage.id}
                      className="max-h-[62vh] w-full object-contain"
                    />
                    <a
                      href={activeImage.url}
                      download
                      target="_blank"
                      rel="noreferrer"
                      aria-label={GENERATE_UI_COPY.canvasDownload}
                      className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#07090E]/75 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-md transition hover:border-[#38BDF8]/50 hover:bg-[#07090E]"
                    >
                      <DownloadIcon size={13} />
                      <span>{GENERATE_UI_COPY.canvasDownload}</span>
                    </a>
                  </div>
                )}

                {activeTask.results.length > 1 ? (
                  <div className="flex items-center justify-center gap-2">
                    {activeTask.results.map((res, idx) => {
                      const selected = idx === activeImageIdx
                      return (
                        <button
                          key={res.id}
                          type="button"
                          onClick={() => setActiveImageIdx(idx)}
                          className={
                            selected
                              ? "h-12 w-12 cursor-pointer overflow-hidden rounded-lg border-2 border-[#38BDF8] shadow-[0_0_12px_rgba(56,189,248,0.45)]"
                              : "h-12 w-12 cursor-pointer overflow-hidden rounded-lg border border-white/15 opacity-70 transition hover:opacity-100"
                          }
                        >
                          <img src={res.url} alt="" className="h-full w-full object-cover" />
                        </button>
                      )
                    })}
                  </div>
                ) : null}

                {activeTask.prompt ? (
                  <p className="mx-auto max-w-xl text-center text-xs leading-5 text-[#94A3B8]">
                    {activeTask.prompt}
                  </p>
                ) : null}
              </div>
            ) : (
              <div className="cijing-glass w-full max-w-xl rounded-2xl p-6">
                <div className="mb-4 flex items-center justify-between text-xs text-[#94A3B8]">
                  <span className="font-mono font-medium text-[#7DD3FC]">
                    {GENERATE_UI_COPY.taskIdPrefix} #{activeTask.id.slice(0, 8)}
                  </span>
                  <span className="tabular-nums text-[#E2B979]">
                    {GENERATE_UI_COPY.reservedPrefix} {activeTask.pointsReserved} {GENERATE_UI_COPY.pointsUnit}
                  </span>
                </div>
                {activeTask.prompt ? (
                  <p className="cijing-inset mb-4 rounded-xl px-3 py-2 text-xs leading-5 text-[#E2E8F0]">
                    {activeTask.prompt}
                  </p>
                ) : null}
                <TaskStatusStepper status={activeTask.status} errorCode={activeTask.errorCode} />
              </div>
            )}
          </div>

          {/* 底部悬浮毛玻璃历史胶片条 */}
          {tasks.length > 0 ? (
            <section className="cijing-glass mt-4 rounded-2xl px-4 py-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-medium text-[#CBD5E1]">{GENERATE_UI_COPY.filmstripHeading}</span>
                <span className="font-mono tabular-nums text-[#64748B]">
                  {tasks.length} {GENERATE_UI_COPY.resultsCountUnit}
                </span>
              </div>
              <div className="cijing-scroll flex items-center gap-2.5 overflow-x-auto pb-0.5">
                {tasks.map((task) => {
                  const isSelected = task.id === activeTask?.id
                  const thumb = task.results[0]?.url
                  const running = !isTerminal(task.status)
                  const failed = task.status === "failed" || task.status === "timeout"
                  return (
                    <button
                      key={task.id}
                      type="button"
                      onClick={() => {
                        setActiveTaskId(task.id)
                        setActiveImageIdx(0)
                      }}
                      className={
                        isSelected
                          ? "relative flex h-16 w-16 shrink-0 cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-[#38BDF8] bg-[#0F141E] shadow-[0_0_16px_rgba(56,189,248,0.35)] transition"
                          : "relative flex h-16 w-16 shrink-0 cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-white/[0.04] opacity-75 transition hover:border-white/25 hover:opacity-100"
                      }
                    >
                      {thumb ? (
                        <img src={thumb} alt="" className="h-full w-full object-cover" />
                      ) : running ? (
                        <div className="flex flex-col items-center gap-1 text-[#7DD3FC]">
                          <LoaderIcon size={16} />
                          <span className="text-[10px] font-medium">#{task.id.slice(0, 4)}</span>
                        </div>
                      ) : failed ? (
                        <div className="flex flex-col items-center gap-0.5 text-[#F87171]">
                          <XIcon size={15} />
                          <span className="text-[10px]">#{task.id.slice(0, 4)}</span>
                        </div>
                      ) : (
                        <ImageIcon size={16} className="text-[#64748B]" />
                      )}
                      {task.results.length > 1 ? (
                        <span className="absolute bottom-1 right-1 rounded bg-[#07090E]/80 px-1 font-mono text-[10px] tabular-nums text-white">
                          {task.results.length}
                        </span>
                      ) : null}
                    </button>
                  )
                })}
              </div>
            </section>
          ) : null}
        </main>
      </div>
    </div>
  )
}
