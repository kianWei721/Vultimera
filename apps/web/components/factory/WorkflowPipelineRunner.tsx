"use client"

import { useEffect, useMemo, useState } from "react"
import {
  ASPECT_RATIOS,
  COMPLIANCE_ITEMS,
  FACTORY_UI_COPY,
  GENERATE_MESSAGE,
  GENERATE_UI_COPY,
  MANUAL_STEP_COPY,
  STEP_STATUS_META,
  TASK_STATUS_META,
  WORKFLOW_RUN_MESSAGE,
  type AspectRatio,
  type TaskStatus,
  type WorkflowRunDTO,
} from "@moto/shared"
import type { PublicWorkflowDTO } from "@moto/domain"
import { TaskStatusStepper } from "@/components/generate/TaskStatusStepper"
import { ManualStep } from "./ManualStep"
import { WorkflowStepTimeline } from "./WorkflowStepTimeline"

interface TaskPollSnapshot {
  id: string
  status: TaskStatus
  errorCode: string | null
}

interface WorkflowPipelineRunnerProps {
  workflow: PublicWorkflowDTO
  run: WorkflowRunDTO
  initialStepId?: string | null
  onActiveStepChange?: (stepId: string) => void
  onBack: () => void
  onRestart: () => void
  onRunUpdated: (run: WorkflowRunDTO) => void
  onBalanceChange: (nextBalance: number) => void
}

const COMPLIANCE_STORAGE_KEY = "moto_compliance_consent_v1"

export function WorkflowPipelineRunner({
  workflow,
  run,
  initialStepId,
  onActiveStepChange,
  onBack,
  onRestart,
  onRunUpdated,
  onBalanceChange,
}: WorkflowPipelineRunnerProps) {
  const validInitialStep =
    initialStepId && workflow.steps.some((s) => s.id === initialStepId)
      ? initialStepId
      : run.currentStepId ?? workflow.steps[0]?.id ?? ""

  const [activeStepId, setActiveStepId] = useState<string>(validInitialStep)

  useEffect(() => {
    if (activeStepId) onActiveStepChange?.(activeStepId)
  }, [activeStepId, onActiveStepChange])
  const [extraPrompts, setExtraPrompts] = useState<Record<string, string>>({})
  const [userRefsByStep, setUserRefsByStep] = useState<Record<string, string[]>>({})
  const [refDraft, setRefDraft] = useState("")
  const [ratioByStep, setRatioByStep] = useState<Record<string, AspectRatio>>({})
  const [selectedAssetByStep, setSelectedAssetByStep] = useState<Record<string, string>>({})
  const [consent, setConsent] = useState(false)
  const [consentOpen, setConsentOpen] = useState(false)

  const [submitting, setSubmitting] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [completing, setCompleting] = useState(false)
  const [archiveTitle, setArchiveTitle] = useState(run.title ?? "")
  const [completedFolder, setCompletedFolder] = useState<string | null>(
    run.status === "completed" && run.title ? `/workflows/${run.title}` : null,
  )
  const [activeTaskPoll, setActiveTaskPoll] = useState<TaskPollSnapshot | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [manualOverrideOpen, setManualOverrideOpen] = useState(false)
  const [manualSuccessMsg, setManualSuccessMsg] = useState<string | null>(null)

  useEffect(() => {
    try {
      if (window.sessionStorage.getItem(COMPLIANCE_STORAGE_KEY) === "1") setConsent(true)
    } catch {
      // ignore storage failure
    }
  }, [])

  const activeStep = useMemo(
    () => workflow.steps.find((s) => s.id === activeStepId) ?? workflow.steps[0],
    [workflow.steps, activeStepId],
  )
  const activeState = useMemo(
    () => run.stepStates.find((s) => s.stepId === activeStep?.id),
    [run.stepStates, activeStep?.id],
  )
  const lockedRefs = activeStep ? run.lockedReferencesByStep[activeStep.id] ?? [] : []
  const userRefs = activeStep ? userRefsByStep[activeStep.id] ?? [] : []
  const extraPrompt = activeStep ? extraPrompts[activeStep.id] ?? "" : ""
  const activeRatio: AspectRatio = activeStep
    ? ratioByStep[activeStep.id] ?? (activeStep.aspectRatio as AspectRatio)
    : "16:9"

  const runningTaskId = activeState?.status === "running" ? activeState.activeTaskId : null

  useEffect(() => {
    if (!runningTaskId) {
      setActiveTaskPoll(null)
      return
    }
    let cancelled = false
    async function pollOnce() {
      try {
        const [taskRes, runRes] = await Promise.all([
          fetch(`/api/tasks/${runningTaskId}`, { cache: "no-store" }),
          fetch(`/api/automation-workflows/${workflow.id}/runs/${run.id}`, { cache: "no-store" }),
        ])
        if (cancelled) return
        if (taskRes.ok) {
          const td = (await taskRes.json()) as { task?: TaskPollSnapshot }
          if (td.task) setActiveTaskPoll(td.task)
        }
        if (runRes.ok) {
          const rd = (await runRes.json()) as { run?: WorkflowRunDTO }
          if (rd.run) onRunUpdated(rd.run)
        }
      } catch {
        // transient network error; retry on next tick
      }
    }
    void pollOnce()
    const timer = window.setInterval(() => void pollOnce(), 2500)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [runningTaskId, workflow.id, run.id, onRunUpdated])

  function toggleConsent(next: boolean) {
    setConsent(next)
    try {
      window.sessionStorage.setItem(COMPLIANCE_STORAGE_KEY, next ? "1" : "0")
    } catch {
      // ignore
    }
  }

  function handleAddUserRef() {
    if (!activeStep) return
    const trimmed = refDraft.trim()
    if (!trimmed) return
    if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
      setErrorMsg(GENERATE_MESSAGE.invalidRefUrl)
      return
    }
    setErrorMsg(null)
    setUserRefsByStep((prev) => ({
      ...prev,
      [activeStep.id]: [...(prev[activeStep.id] ?? []), trimmed],
    }))
    setRefDraft("")
  }

  function handleRemoveUserRef(idx: number) {
    if (!activeStep) return
    setUserRefsByStep((prev) => ({
      ...prev,
      [activeStep.id]: (prev[activeStep.id] ?? []).filter((_, i) => i !== idx),
    }))
  }

  async function handleRunStep() {
    if (!activeStep || !activeState) return
    if (!consent) {
      setConsentOpen(true)
      setErrorMsg(GENERATE_MESSAGE.complianceRequired)
      return
    }
    setSubmitting(true)
    setErrorMsg(null)
    try {
      const res = await fetch(
        `/api/automation-workflows/${workflow.id}/steps/${activeStep.id}/generate`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            prompt: extraPrompt,
            referenceUrls: userRefs,
            aspectRatio: activeRatio,
            workflowRunId: run.id,
            complianceConsent: true,
          }),
        },
      )
      const data = (await res.json()) as {
        error?: string
        run?: WorkflowRunDTO
        task?: TaskPollSnapshot
        pointsBalance?: number
      }
      if (!res.ok) {
        setErrorMsg(data.error ?? WORKFLOW_RUN_MESSAGE.stepSubmitFailed)
        return
      }
      if (data.run) onRunUpdated(data.run)
      if (data.task) setActiveTaskPoll(data.task)
      if (typeof data.pointsBalance === "number") onBalanceChange(data.pointsBalance)
    } catch {
      setErrorMsg(WORKFLOW_RUN_MESSAGE.stepSubmitFailed)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleConfirmStep() {
    if (!activeStep || !activeState) return
    const chosenId =
      selectedAssetByStep[activeStep.id] ??
      activeState.chosenAssetId ??
      activeState.candidateAssets[0]?.id
    if (!chosenId) {
      setErrorMsg(WORKFLOW_RUN_MESSAGE.stepNotAwaitingConfirm)
      return
    }
    setConfirming(true)
    setErrorMsg(null)
    try {
      const res = await fetch(
        `/api/automation-workflows/${workflow.id}/steps/${activeStep.id}/confirm`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            workflowRunId: run.id,
            assetId: chosenId,
          }),
        },
      )
      const data = (await res.json()) as { error?: string; run?: WorkflowRunDTO }
      if (!res.ok) {
        setErrorMsg(data.error ?? WORKFLOW_RUN_MESSAGE.stepConfirmFailed)
        return
      }
      if (data.run) {
        onRunUpdated(data.run)
        if (data.run.currentStepId && data.run.currentStepId !== activeStep.id) {
          setActiveStepId(data.run.currentStepId)
        }
      }
    } catch {
      setErrorMsg(WORKFLOW_RUN_MESSAGE.stepConfirmFailed)
    } finally {
      setConfirming(false)
    }
  }

  async function handleCompleteWorkflow() {
    const trimmed = archiveTitle.trim()
    if (!trimmed) {
      setErrorMsg(WORKFLOW_RUN_MESSAGE.invalidRunTitle)
      return
    }
    setCompleting(true)
    setErrorMsg(null)
    try {
      const res = await fetch(
        `/api/automation-workflows/${workflow.id}/runs/${run.id}/complete`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title: trimmed }),
        },
      )
      const data = (await res.json()) as {
        error?: string
        run?: WorkflowRunDTO
        folder?: string
      }
      if (!res.ok) {
        setErrorMsg(data.error ?? WORKFLOW_RUN_MESSAGE.runCompleteFailed)
        return
      }
      if (data.run) onRunUpdated(data.run)
      if (data.folder) setCompletedFolder(data.folder)
    } catch {
      setErrorMsg(WORKFLOW_RUN_MESSAGE.runCompleteFailed)
    } finally {
      setCompleting(false)
    }
  }

  if (!activeStep || !activeState) return null

  const stepIndex = workflow.steps.findIndex((s) => s.id === activeStep.id)
  const isLocked = activeState.status === "locked"
  const isRunning = activeState.status === "running"
  const isManual = activeStep.stepKind === "manual"
  const chosenAssetId =
    selectedAssetByStep[activeStep.id] ??
    activeState.chosenAssetId ??
    activeState.candidateAssets[0]?.id ??
    null
  const statusMeta = STEP_STATUS_META[activeState.status]

  return (
    <div className="space-y-5">
      <div className="cijing-glass flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="rounded-full border border-[#181613]/12 bg-white/80 px-3.5 py-1.5 text-xs font-medium text-[#5f5950] transition hover:border-[#9e753b]/45 hover:text-[#181613]"
          >
            {FACTORY_UI_COPY.backToCatalog}
          </button>
          <div>
            <h1 className="text-base font-semibold text-[#181613]">{workflow.title}</h1>
            <p className="font-mono text-[11px] tabular-nums text-[#8b8378]">
              {workflow.stepCount} {FACTORY_UI_COPY.stepUnit} · {run.id.slice(0, 8)}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onRestart}
          className="rounded-full border border-[#181613]/12 bg-white/80 px-3.5 py-1.5 text-xs font-medium text-[#5f5950] transition hover:border-[#9e753b]/45 hover:text-[#181613]"
        >
          {FACTORY_UI_COPY.restartRun}
        </button>
      </div>

      <div className="grid min-w-0 gap-6 lg:grid-cols-[310px_minmax(0,1fr)]">
        <WorkflowStepTimeline
          steps={workflow.steps}
          stepStates={run.stepStates}
          activeStepId={activeStep.id}
          onSelectStep={(id) => {
            setErrorMsg(null)
            setManualSuccessMsg(null)
            setManualOverrideOpen(false)
            setActiveStepId(id)
          }}
        />

        <div className="min-w-0 space-y-5">
          <section className="cijing-glass rounded-3xl p-6">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#181613]/10 pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-[#9e753b]/15 px-2 py-0.5 font-mono text-xs font-semibold text-[#855f2a]">
                    {activeStep.sequenceLabel}
                  </span>
                  <h2 className="text-lg font-semibold text-[#181613]">{activeStep.title}</h2>
                </div>
                <p className="mt-1.5 text-xs text-[#5f5950]">{statusMeta.hint}</p>
              </div>

              <div className="flex flex-col items-end gap-1.5">
                {activeStep.qualityLabel ? (
                  <span className="cijing-inset rounded-full px-3 py-1 text-[11px] font-medium text-[#5f5950]">
                    {activeStep.qualityLabel}
                  </span>
                ) : null}
                {activeStep.hasServerPrompt ? (
                  <span className="rounded-full border border-[#246a55]/25 bg-[#246a55]/10 px-3 py-0.5 text-[11px] font-medium text-[#1f5d4a]">
                    {FACTORY_UI_COPY.serverPromptProtected}
                  </span>
                ) : null}
              </div>
            </div>

            {isLocked ? (
              <div className="mt-4 rounded-xl border border-[#a45e16]/25 bg-[#a45e16]/10 p-4 text-xs text-[#7d470e]">
                <p className="font-semibold">{FACTORY_UI_COPY.lockedOverlayTitle}</p>
                <p className="mt-1 opacity-85">{STEP_STATUS_META.locked.hint}</p>
              </div>
            ) : null}

            {isManual ? (
              <ManualStep
                workflowId={workflow.id}
                stepId={activeStep.id}
                workflowRunId={run.id}
                slotId={activeStep.inputSlots[0]?.id}
                isManualKind
                disabled={isLocked || isRunning}
                onApplied={(updatedRun, message) => {
                  onRunUpdated(updatedRun)
                  setErrorMsg(null)
                  setManualSuccessMsg(message)
                }}
              />
            ) : null}

            {manualSuccessMsg ? (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#246a55]/30 bg-[#246a55]/10 px-4 py-3 text-xs text-[#1f5d4a]">
                <span>{manualSuccessMsg}</span>
                {run.currentStepId && run.currentStepId !== activeStep.id ? (
                  <button
                    type="button"
                    onClick={() => {
                      setManualSuccessMsg(null)
                      setManualOverrideOpen(false)
                      if (run.currentStepId) setActiveStepId(run.currentStepId)
                    }}
                    className="rounded-lg bg-[#246a55] px-3 py-1 text-[11px] font-semibold text-white hover:opacity-90"
                  >
                    {MANUAL_STEP_COPY.nextStepAction}
                  </button>
                ) : null}
              </div>
            ) : null}

            {activeStep.visiblePrompt ? (
              <div className="cijing-inset mt-4 rounded-xl p-4">
                <p className="text-[11px] font-semibold text-[#8b8378]">
                  {FACTORY_UI_COPY.visiblePromptLabel}
                </p>
                <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-[#181613]">
                  {activeStep.visiblePrompt}
                </p>
              </div>
            ) : null}

            {/* 输入槽与自动继承的上一步锁定图 */}
            <div className="mt-5 space-y-3">
              <p className="text-xs font-semibold text-[#181613]">{FACTORY_UI_COPY.inputSlotsHeading}</p>

              {lockedRefs.length > 0 ? (
                <div className="rounded-xl border border-[#246a55]/30 bg-[#246a55]/8 p-3.5">
                  <p className="text-xs font-semibold text-[#1f5d4a]">
                    {FACTORY_UI_COPY.autoLockedNotice}
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-3">
                    {lockedRefs.map((lr) => (
                      <div
                        key={`${lr.sourceStepId}-${lr.url}`}
                        className="flex items-center gap-2 rounded-lg border border-[#246a55]/25 bg-white/90 p-1.5 pr-3 shadow-sm"
                      >
                        <img
                          src={lr.url}
                          alt={lr.sourceStepId}
                          className="h-10 w-10 rounded object-cover"
                        />
                        <span className="font-mono text-[11px] font-medium text-[#1f5d4a]">
                          {lr.sourceStepId}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="grid gap-2 sm:grid-cols-2">
                {activeStep.inputSlots.map((slot) => (
                  <div
                    key={slot.id}
                    className="cijing-inset flex items-center justify-between rounded-xl px-3.5 py-2.5 text-xs"
                  >
                    <span className="font-medium text-[#181613]">{slot.label}</span>
                    <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-[#5f5950]">
                      {slot.required ? FACTORY_UI_COPY.slotRequiredBadge : FACTORY_UI_COPY.slotOptionalBadge}
                    </span>
                  </div>
                ))}
              </div>

              <div className="space-y-2 pt-1">
                <p className="text-xs text-[#5f5950]">{FACTORY_UI_COPY.userRefsHeading}</p>
                <div className="flex gap-2">
                  <input
                    type="url"
                    disabled={isLocked || isRunning}
                    value={refDraft}
                    onChange={(e) => setRefDraft(e.target.value)}
                    placeholder={GENERATE_UI_COPY.refUrlPlaceholder}
                    className="cijing-inset flex-1 rounded-xl px-3.5 py-2 text-xs text-[#181613] outline-none placeholder:text-[#8b8378] focus:border-[#9e753b] focus:bg-white disabled:opacity-50"
                  />
                  <button
                    type="button"
                    disabled={isLocked || isRunning}
                    onClick={handleAddUserRef}
                    className="rounded-xl border border-[#181613]/12 bg-white px-3.5 py-2 text-xs font-medium text-[#181613] hover:border-[#9e753b]/50 disabled:opacity-50"
                  >
                    {GENERATE_UI_COPY.addRefButton}
                  </button>
                </div>

                {userRefs.length > 0 ? (
                  <ul className="space-y-1.5">
                    {userRefs.map((url, idx) => (
                      <li
                        key={`${url}-${idx}`}
                        className="cijing-inset flex items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-xs text-[#5f5950]"
                      >
                        <span className="min-w-0 truncate">{url}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveUserRef(idx)}
                          className="shrink-0 font-medium text-rose-700 hover:text-rose-900"
                        >
                          {GENERATE_UI_COPY.removeRefButton}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>

            {/* 补充提示词与比例 */}
            <div className="mt-5 grid gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#181613]">
                  {FACTORY_UI_COPY.extraPromptLabel}
                </label>
                <textarea
                  rows={3}
                  disabled={isLocked || isRunning}
                  value={extraPrompt}
                  onChange={(e) =>
                    setExtraPrompts((prev) => ({ ...prev, [activeStep.id]: e.target.value }))
                  }
                  placeholder={FACTORY_UI_COPY.extraPromptPlaceholder}
                  className="cijing-inset w-full rounded-xl px-3.5 py-2.5 text-xs text-[#181613] outline-none placeholder:text-[#8b8378] focus:border-[#9e753b] focus:bg-white disabled:opacity-50"
                />
              </div>

              <div>
                <p className="mb-1.5 text-xs font-semibold text-[#181613]">{FACTORY_UI_COPY.aspectRatioLabel}</p>
                <div className="flex flex-wrap gap-1.5">
                  {ASPECT_RATIOS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      disabled={isLocked || isRunning}
                      onClick={() => setRatioByStep((prev) => ({ ...prev, [activeStep.id]: r }))}
                      className={
                        activeRatio === r
                          ? "rounded-lg border border-[#9e753b]/60 bg-[#9e753b]/15 px-2.5 py-1 text-xs font-semibold tabular-nums text-[#855f2a]"
                          : "rounded-lg border border-[#181613]/12 bg-white/75 px-2.5 py-1 text-xs tabular-nums text-[#5f5950] hover:border-[#9e753b]/40"
                      }
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* 合规声明 */}
            <div className="cijing-inset mt-5 rounded-xl p-3.5">
              <div className="flex items-center justify-between gap-2">
                <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-[#181613]">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => toggleConsent(e.target.checked)}
                    className="h-4 w-4 accent-[#9e753b]"
                  />
                  <span>
                    {consent ? GENERATE_UI_COPY.complianceReady : GENERATE_UI_COPY.compliancePending}
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() => setConsentOpen((v) => !v)}
                  className="text-xs font-medium text-[#9e753b] hover:underline"
                >
                  {consentOpen ? GENERATE_UI_COPY.complianceCollapse : GENERATE_UI_COPY.complianceExpand}
                </button>
              </div>
              {consentOpen ? (
                <ul className="mt-3 space-y-1.5 border-t border-[#181613]/10 pt-2.5 text-xs text-[#5f5950]">
                  {COMPLIANCE_ITEMS.map((item) => (
                    <li key={item}>• {item}</li>
                  ))}
                </ul>
              ) : null}
            </div>

            {errorMsg ? (
              <div className="mt-4 rounded-xl border border-rose-500/25 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
                {errorMsg}
              </div>
            ) : null}

            {activeState.lastTaskStatus === "failed" || activeState.lastTaskStatus === "timeout" ? (
              <div className="mt-4 rounded-xl border border-[#a45e16]/30 bg-[#a45e16]/10 px-4 py-2.5 text-xs text-[#7d470e]">
                {FACTORY_UI_COPY.lastErrorPrefix}
                {TASK_STATUS_META[activeState.lastTaskStatus].hint}
              </div>
            ) : null}

            {/* 7 态实时进度 */}
            {activeTaskPoll ? (
              <div className="mt-4 rounded-2xl border border-[#181613]/10 bg-white/80 p-4">
                <TaskStatusStepper
                  status={activeTaskPoll.status}
                  errorCode={activeTaskPoll.errorCode}
                />
              </div>
            ) : null}

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#181613]/10 pt-4">
              <button
                type="button"
                disabled={stepIndex <= 0}
                onClick={() => {
                  const prev = workflow.steps[stepIndex - 1]
                  if (prev) setActiveStepId(prev.id)
                }}
                className="rounded-xl border border-[#181613]/12 bg-white px-4 py-2 text-xs font-medium text-[#5f5950] transition hover:border-[#9e753b]/45 hover:text-[#181613] disabled:opacity-40"
              >
                {FACTORY_UI_COPY.prevStepButton}
              </button>

              <div className="flex flex-wrap items-center gap-2.5">
                {!isManual ? (
                  <button
                    type="button"
                    disabled={isLocked || isRunning}
                    onClick={() => setManualOverrideOpen((v) => !v)}
                    className="rounded-xl border border-[#9e753b]/35 bg-[#9e753b]/10 px-4 py-2.5 text-xs font-medium text-[#855f2a] transition hover:bg-[#9e753b]/18 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {manualOverrideOpen
                      ? MANUAL_STEP_COPY.overrideToggleHide
                      : MANUAL_STEP_COPY.overrideToggleShow}
                  </button>
                ) : null}

                {!isManual ? (
                  <button
                    type="button"
                    disabled={isLocked || isRunning || submitting}
                    onClick={() => void handleRunStep()}
                    className="cijing-cta rounded-xl px-5 py-2.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {isRunning || submitting
                      ? FACTORY_UI_COPY.runningStepButton
                      : activeState.candidateAssets.length > 0
                        ? FACTORY_UI_COPY.reRunStepButton
                        : FACTORY_UI_COPY.runStepButton}
                  </button>
                ) : null}

                <button
                  type="button"
                  disabled={
                    isLocked ||
                    isRunning ||
                    confirming ||
                    activeState.candidateAssets.length === 0
                  }
                  onClick={() => void handleConfirmStep()}
                  className="rounded-xl border border-[#246a55]/40 bg-[#246a55] px-5 py-2.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {confirming ? FACTORY_UI_COPY.confirmingButton : FACTORY_UI_COPY.confirmStepButton}
                </button>
              </div>
            </div>

            {!isManual && manualOverrideOpen ? (
              <ManualStep
                workflowId={workflow.id}
                stepId={activeStep.id}
                workflowRunId={run.id}
                slotId={activeStep.inputSlots[0]?.id}
                isManualKind={false}
                disabled={isLocked || isRunning}
                onApplied={(updatedRun, message) => {
                  onRunUpdated(updatedRun)
                  setErrorMsg(null)
                  setManualOverrideOpen(false)
                  setManualSuccessMsg(message)
                }}
              />
            ) : null}
          </section>

          {/* 候选结果画廊 */}
          <section className="cijing-glass rounded-3xl p-6">
            <h3 className="text-sm font-semibold text-[#181613]">{FACTORY_UI_COPY.resultsHeading}</h3>

            {activeState.candidateAssets.length === 0 ? (
              <p className="mt-3 text-xs text-[#8b8378]">{FACTORY_UI_COPY.noResultsYet}</p>
            ) : (
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {activeState.candidateAssets.map((asset) => {
                  const isSelected = chosenAssetId === asset.id
                  const isConfirmedAsset = activeState.chosenAssetId === asset.id
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() =>
                        setSelectedAssetByStep((prev) => ({ ...prev, [activeStep.id]: asset.id }))
                      }
                      className={
                        isSelected
                          ? "group overflow-hidden rounded-2xl border-2 border-[#9e753b] bg-white text-left shadow-md"
                          : "group overflow-hidden rounded-2xl border border-[#181613]/10 bg-white/80 text-left transition hover:border-[#9e753b]/50"
                      }
                    >
                      <img
                        src={asset.url}
                        alt={activeStep.title}
                        className="aspect-[4/3] w-full object-cover"
                      />
                      <div className="flex items-center justify-between px-3 py-2 text-xs">
                        <span className="font-mono text-[#5f5950]">{asset.id.slice(0, 8)}</span>
                        {isConfirmedAsset ? (
                          <span className="font-semibold text-[#246a55]">{FACTORY_UI_COPY.confirmedBadge}</span>
                        ) : isSelected ? (
                          <span className="font-semibold text-[#9e753b]">{FACTORY_UI_COPY.selectedBadge}</span>
                        ) : null}
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </section>

          {/* 完成并归档 */}
          {run.complete ? (
            <section className="rounded-3xl border border-[#246a55]/30 bg-[#246a55]/10 p-6">
              <p className="text-sm font-semibold text-[#1f5d4a]">
                {FACTORY_UI_COPY.completeBanner}
              </p>

              {completedFolder ? (
                <p className="mt-2 text-xs text-[#1f5d4a]">
                  {FACTORY_UI_COPY.completedNotice} {completedFolder}
                </p>
              ) : (
                <div className="mt-3 flex flex-wrap gap-3">
                  <input
                    type="text"
                    value={archiveTitle}
                    onChange={(e) => setArchiveTitle(e.target.value)}
                    placeholder={FACTORY_UI_COPY.completeTitlePlaceholder}
                    className="flex-1 rounded-xl border border-[#246a55]/30 bg-white px-4 py-2 text-xs text-[#181613] outline-none placeholder:text-[#8b8378] focus:border-[#246a55]"
                  />
                  <button
                    type="button"
                    disabled={completing}
                    onClick={() => void handleCompleteWorkflow()}
                    className="rounded-xl bg-[#246a55] px-5 py-2 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
                  >
                    {completing ? FACTORY_UI_COPY.completingButton : FACTORY_UI_COPY.completeButton}
                  </button>
                </div>
              )}
            </section>
          ) : null}
        </div>
      </div>
    </div>
  )
}
