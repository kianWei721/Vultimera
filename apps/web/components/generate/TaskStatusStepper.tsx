import { GENERATE_UI_COPY, TASK_STATUS, TASK_STATUS_META, type TaskStatus } from "@moto/shared"

interface TaskStatusStepperProps {
  status: TaskStatus
  errorCode: string | null
}

const ACTIVE_STAGES = TASK_STATUS

export function TaskStatusStepper({ status, errorCode }: TaskStatusStepperProps) {
  const meta = TASK_STATUS_META[status] ?? TASK_STATUS_META.queued
  const isError = status === "failed" || status === "timeout"
  const isActive = !isError && status !== "finished"
  const activeIdx = ACTIVE_STAGES.indexOf(status as (typeof ACTIVE_STAGES)[number])

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className={
              isError
                ? "inline-flex h-2 w-2 rounded-full bg-[#F87171]"
                : status === "finished"
                  ? "inline-flex h-2 w-2 rounded-full bg-[#34D399]"
                  : "inline-flex h-2 w-2 animate-pulse rounded-full bg-[#38BDF8] shadow-[0_0_8px_rgba(56,189,248,0.8)]"
            }
          />
          <span
            className={
              isError
                ? "text-sm font-medium text-[#FCA5A5]"
                : status === "finished"
                  ? "text-sm font-medium text-[#6EE7B7]"
                  : "text-sm font-medium text-white"
            }
          >
            {meta.label}
          </span>
          {isActive ? (
            <span className="font-mono text-xs tabular-nums text-[#7DD3FC]">
              {Math.max(1, activeIdx + 1)} / {ACTIVE_STAGES.length}
            </span>
          ) : null}
          {isError ? (
            <span className="rounded-md border border-[#FBBF24]/25 bg-[#FBBF24]/10 px-2 py-0.5 text-xs font-medium text-[#FDE68A]">
              {GENERATE_UI_COPY.refundedBadge}
            </span>
          ) : null}
        </div>
        {errorCode ? <span className="font-mono text-xs text-[#FCA5A5]">{errorCode}</span> : null}
      </div>

      <p className="text-xs leading-5 text-[#94A3B8]">{meta.hint}</p>

      <div className="grid grid-cols-7 gap-1.5 pt-0.5">
        {ACTIVE_STAGES.map((stage, idx) => {
          const done = !isError && activeIdx >= idx
          const current = !isError && activeIdx === idx && status !== "finished"
          return (
            <div key={stage} className="space-y-1">
              <div
                className={
                  isError
                    ? "h-1 rounded-full bg-[#F87171]/30"
                    : current
                      ? "cijing-dag-flow h-1 rounded-full"
                      : done
                        ? "h-1 rounded-full bg-[#34D399]"
                        : "h-1 rounded-full bg-white/10"
                }
              />
              <p
                className={
                  current
                    ? "truncate text-[11px] font-medium text-[#7DD3FC]"
                    : done
                      ? "truncate text-[11px] text-[#CBD5E1]"
                      : "truncate text-[11px] text-[#64748B]"
                }
              >
                {TASK_STATUS_META[stage].label}
              </p>
            </div>
          )
        })}
      </div>
    </div>
  )
}
