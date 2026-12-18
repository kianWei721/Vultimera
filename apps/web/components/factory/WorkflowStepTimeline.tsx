"use client"

import { FACTORY_UI_COPY, STEP_STATUS_META, type StepRuntimeState, type StepStatus } from "@moto/shared"
import type { PublicWorkflowStepDTO } from "@moto/domain"

interface WorkflowStepTimelineProps {
  steps: PublicWorkflowStepDTO[]
  stepStates: StepRuntimeState[]
  activeStepId: string
  onSelectStep: (stepId: string) => void
}

function statusBadgeClass(status: StepStatus): string {
  switch (status) {
    case "confirmed":
      return "border-[#246a55]/30 bg-[#246a55]/10 text-[#1f5d4a]"
    case "awaiting_confirm":
      return "border-[#9e753b]/40 bg-[#9e753b]/15 text-[#7a5725]"
    case "running":
      return "border-[#a45e16]/40 bg-[#a45e16]/12 text-[#8a4d0e] animate-pulse"
    case "ready":
      return "border-[#9e753b]/35 bg-[#9e753b]/10 text-[#855f2a]"
    default:
      return "border-[#181613]/10 bg-[#181613]/[0.04] text-[#8b8378]"
  }
}

export function WorkflowStepTimeline({
  steps,
  stepStates,
  activeStepId,
  onSelectStep,
}: WorkflowStepTimelineProps) {
  const stateById = new Map(stepStates.map((s) => [s.stepId, s]))
  const stepTitleById = new Map(steps.map((s) => [s.id, s.sequenceLabel]))
  const confirmedCount = stepStates.filter((s) => s.status === "confirmed").length

  return (
    <aside className="cijing-glass rounded-3xl p-4">
      <div className="mb-3 flex items-center justify-between px-1">
        <h2 className="text-xs font-semibold tracking-wide text-[#181613]">
          {FACTORY_UI_COPY.timelineHeading}
        </h2>
        <span className="font-mono text-xs tabular-nums text-[#246a55]">
          {confirmedCount} / {steps.length}
        </span>
      </div>

      <div className="mb-3 h-1 overflow-hidden rounded-full bg-[#181613]/8">
        <div
          className="cijing-dag-flow h-full rounded-full transition-all duration-300"
          style={{ width: `${steps.length > 0 ? Math.max(8, (confirmedCount / steps.length) * 100) : 0}%` }}
        />
      </div>

      <ol className="space-y-2.5">
        {steps.map((step) => {
          const state = stateById.get(step.id)
          const status: StepStatus = state?.status ?? "locked"
          const selected = step.id === activeStepId
          const meta = STEP_STATUS_META[status]

          return (
            <li key={step.id}>
              <button
                type="button"
                onClick={() => onSelectStep(step.id)}
                className={
                  selected
                    ? "flex w-full items-start gap-3 rounded-2xl border border-[#9e753b]/60 bg-white p-3 text-left shadow-sm transition"
                    : "flex w-full items-start gap-3 rounded-2xl border border-[#181613]/10 bg-white/60 p-3 text-left transition hover:border-[#9e753b]/35 hover:bg-white/90"
                }
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold tracking-wider text-[#9e753b]">
                      {step.sequenceLabel}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusBadgeClass(status)}`}
                    >
                      {meta.label}
                    </span>
                  </div>

                  <p className="mt-1 truncate text-xs font-semibold text-[#181613]">{step.title}</p>

                  <p className="mt-1 text-[11px] text-[#8b8378]">
                    {step.dependsOn.length > 0
                      ? `${FACTORY_UI_COPY.dependsOnPrefix}: ${step.dependsOn
                          .map((d) => stepTitleById.get(d) ?? d)
                          .join(", ")}`
                      : FACTORY_UI_COPY.noDependsLabel}
                  </p>
                </div>

                {state?.chosenAssetUrl ? (
                  <img
                    src={state.chosenAssetUrl}
                    alt={step.title}
                    className="h-12 w-12 shrink-0 rounded-lg border border-[#246a55]/40 object-cover"
                  />
                ) : null}
              </button>
            </li>
          )
        })}
      </ol>
    </aside>
  )
}
