"use client"

import { useCallback, useEffect, useState } from "react"
import {
  GENERATE_UI_COPY,
  MOBILE_COPY,
  WORKFLOW_RUN_MESSAGE,
  type SessionUser,
  type WorkflowRunDTO,
} from "@moto/shared"
import type { PublicWorkflowDTO } from "@moto/domain"
import { WorkspaceHeader } from "@/components/workspace/WorkspaceHeader"
import { PorcelainBackdrop } from "@/components/ui/PorcelainBackdrop"
import { clearMobileResume, readMobileResume, writeMobileResume } from "@/lib/mobile-resume"
import { WorkflowCatalogView } from "./WorkflowCatalogView"
import { WorkflowPipelineRunner } from "./WorkflowPipelineRunner"

interface FactoryWorkbenchProps {
  embedded?: boolean
  resumeStorageKey?: string
  initialUser: SessionUser | null
  initialWorkflows: PublicWorkflowDTO[]
  initialPinnedIds: string[]
  unlockedIds: string[]
}

export function FactoryWorkbench({
  embedded = false,
  resumeStorageKey,
  initialUser,
  initialWorkflows,
  initialPinnedIds,
  unlockedIds,
}: FactoryWorkbenchProps) {
  const [pointsBalance, setPointsBalance] = useState(initialUser?.pointsBalance ?? 0)
  const [pinnedIds, setPinnedIds] = useState<string[]>(initialPinnedIds)
  const [search, setSearch] = useState("")
  const [startingId, setStartingId] = useState<string | null>(null)
  const [pinBusyId, setPinBusyId] = useState<string | null>(null)
  const [catalogError, setCatalogError] = useState<string | null>(null)

  const [activeWorkflow, setActiveWorkflow] = useState<PublicWorkflowDTO | null>(null)
  const [activeRun, setActiveRun] = useState<WorkflowRunDTO | null>(null)
  const [restoredStepId, setRestoredStepId] = useState<string | null>(null)
  const [restoring, setRestoring] = useState(false)

  // 移动端本地续跑：从 localStorage 恢复上次工作流、runId 与步骤
  useEffect(() => {
    if (!resumeStorageKey) return
    const saved = readMobileResume(window.localStorage, resumeStorageKey)
    if (!saved) return
    const matchedWf = initialWorkflows.find((w) => w.id === saved.workflowId)
    if (!matchedWf) {
      clearMobileResume(window.localStorage, resumeStorageKey)
      return
    }
    let cancelled = false
    setRestoring(true)
    fetch(`/api/automation-workflows/${matchedWf.id}/runs/${saved.runId}`, { cache: "no-store" })
      .then(async (res) => {
        if (cancelled) return
        if (!res.ok) {
          clearMobileResume(window.localStorage, resumeStorageKey)
          return
        }
        const data = (await res.json()) as { run?: WorkflowRunDTO }
        if (!data.run) {
          clearMobileResume(window.localStorage, resumeStorageKey)
          return
        }
        setActiveWorkflow(matchedWf)
        setActiveRun(data.run)
        setRestoredStepId(saved.stepId ?? data.run.currentStepId)
      })
      .catch(() => {
        if (!cancelled) setCatalogError(MOBILE_COPY.restoreFailed)
      })
      .finally(() => {
        if (!cancelled) setRestoring(false)
      })
    return () => {
      cancelled = true
    }
  }, [resumeStorageKey, initialWorkflows])

  const handleStepChange = useCallback(
    (stepId: string) => {
      if (!resumeStorageKey || !activeWorkflow || !activeRun) return
      writeMobileResume(window.localStorage, resumeStorageKey, {
        workflowId: activeWorkflow.id,
        runId: activeRun.id,
        stepId,
      })
    },
    [resumeStorageKey, activeWorkflow, activeRun],
  )

  const handleRunUpdated = useCallback(
    (nextRun: WorkflowRunDTO) => {
      setActiveRun(nextRun)
      if (resumeStorageKey && activeWorkflow) {
        writeMobileResume(window.localStorage, resumeStorageKey, {
          workflowId: activeWorkflow.id,
          runId: nextRun.id,
          stepId: nextRun.currentStepId,
        })
      }
    },
    [resumeStorageKey, activeWorkflow],
  )

  async function handleTogglePin(workflowId: string) {
    setPinBusyId(workflowId)
    setCatalogError(null)
    const exists = pinnedIds.includes(workflowId)
    const nextIds = exists
      ? pinnedIds.filter((id) => id !== workflowId)
      : [...pinnedIds, workflowId]
    try {
      const res = await fetch("/api/account/workflow-pins", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workflowIds: nextIds }),
      })
      const data = (await res.json()) as { error?: string; workflowIds?: string[] }
      if (!res.ok) {
        setCatalogError(data.error ?? WORKFLOW_RUN_MESSAGE.pinUpdateFailed)
        return
      }
      if (Array.isArray(data.workflowIds)) setPinnedIds(data.workflowIds)
    } catch {
      setCatalogError(WORKFLOW_RUN_MESSAGE.pinUpdateFailed)
    } finally {
      setPinBusyId(null)
    }
  }

  async function handleStartWorkflow(wf: PublicWorkflowDTO) {
    setStartingId(wf.id)
    setCatalogError(null)
    try {
      const res = await fetch(`/api/automation-workflows/${wf.id}/runs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      })
      const data = (await res.json()) as { error?: string; run?: WorkflowRunDTO }
      if (!res.ok || !data.run) {
        setCatalogError(data.error ?? WORKFLOW_RUN_MESSAGE.runStartFailed)
        return
      }
      setActiveWorkflow(wf)
      setActiveRun(data.run)
      setRestoredStepId(data.run.currentStepId)
      if (resumeStorageKey) {
        writeMobileResume(window.localStorage, resumeStorageKey, {
          workflowId: wf.id,
          runId: data.run.id,
          stepId: data.run.currentStepId,
        })
      }
    } catch {
      setCatalogError(WORKFLOW_RUN_MESSAGE.runStartFailed)
    } finally {
      setStartingId(null)
    }
  }

  return (
    <div
      className={
        embedded
          ? "min-w-0 text-[#181613]"
          : "relative isolate min-h-screen bg-[#f7f4ee] text-[#181613]"
      }
    >
      {!embedded ? <PorcelainBackdrop intensity="subtle" /> : null}
      {!embedded && <WorkspaceHeader user={initialUser} pointsBalance={pointsBalance} />}
      <main className="relative z-10 mx-auto max-w-[1480px] min-w-0 px-4 py-5 sm:px-6 lg:px-8">
        {embedded ? (
          <div className="cijing-glass mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-xs">
            <span className="text-[#5f5950]">{MOBILE_COPY.localProgressNotice}</span>
            <span className="font-semibold tabular-nums text-[#9e753b]">
              {GENERATE_UI_COPY.balanceLabel} {pointsBalance} {GENERATE_UI_COPY.pointsUnit}
            </span>
          </div>
        ) : null}

        {restoring ? (
          <div className="cijing-glass rounded-2xl p-8 text-center text-xs text-[#5f5950]">
            {MOBILE_COPY.restoring}
          </div>
        ) : activeWorkflow && activeRun ? (
          <WorkflowPipelineRunner
            key={activeRun.id}
            workflow={activeWorkflow}
            run={activeRun}
            initialStepId={restoredStepId}
            onActiveStepChange={handleStepChange}
            onBack={() => {
              setActiveWorkflow(null)
              setActiveRun(null)
              setRestoredStepId(null)
              if (resumeStorageKey) clearMobileResume(window.localStorage, resumeStorageKey)
            }}
            onRestart={() => void handleStartWorkflow(activeWorkflow)}
            onRunUpdated={handleRunUpdated}
            onBalanceChange={setPointsBalance}
          />
        ) : (
          <WorkflowCatalogView
            workflows={initialWorkflows}
            pinnedIds={pinnedIds}
            unlockedIds={unlockedIds}
            search={search}
            startingId={startingId}
            pinBusyId={pinBusyId}
            errorMessage={catalogError}
            onSearchChange={setSearch}
            onTogglePin={(id) => void handleTogglePin(id)}
            onStartWorkflow={(wf) => void handleStartWorkflow(wf)}
          />
        )}
      </main>
    </div>
  )
}
