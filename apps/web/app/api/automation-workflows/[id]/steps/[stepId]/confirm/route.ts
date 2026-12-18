import { NextRequest } from "next/server"
import { AppError, WORKFLOW_MESSAGE, WORKFLOW_RUN_MESSAGE } from "@moto/shared"
import {
  buildWorkflowRunDTO,
  confirmStepResult,
  currentStep,
  normalizePublicInputSlots,
  parseStepIdParam,
  parseStoredRuntimeStates,
  parseWorkflowId,
  parseWorkflowStepConfirmInput,
} from "@moto/domain"
import { confirmWorkflowStepAtomic, getPublishedSystemWorkflowById } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"
import { requireWorkflowAccess } from "@/lib/workflow-access"

/** POST /api/automation-workflows/[id]/steps/[stepId]/confirm：确认本步产物并解锁下一步 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string; stepId: string }> },
) {
  try {
    const { id: rawId, stepId: rawStepId } = await context.params
    const workflowId = parseWorkflowId(rawId)
    const stepId = parseStepIdParam(rawStepId)

    let body: unknown
    try {
      body = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }
    const input = parseWorkflowStepConfirmInput(body)

    const session = await requireSession()
    await requireWorkflowAccess(session, workflowId)
    const wf = await getPublishedSystemWorkflowById(workflowId)
    if (!wf) return fail("NOT_FOUND", WORKFLOW_MESSAGE.workflowNotFound)
    if (!wf.steps.some((s) => s.id === stepId)) {
      return fail("NOT_FOUND", WORKFLOW_RUN_MESSAGE.stepNotFound)
    }

    const dagNodes = wf.steps.map((s) => ({
      id: s.id,
      dependsOn: s.dependsOn,
      inputSlots: normalizePublicInputSlots(s.inputSlots),
    }))

    const res = await confirmWorkflowStepAtomic({
      tenantId: session.tenantId,
      userId: session.user.id,
      workflowId,
      workflowRunId: input.workflowRunId,
      computeConfirm: (stored) => {
        const out = confirmStepResult(dagNodes, parseStoredRuntimeStates(stored), stepId, {
          assetId: input.assetId,
          assetUrl: input.assetUrl,
        })
        if (!out.ok) return out
        return {
          ok: true,
          nextStepStates: out.states,
          nextCurrentStepId: currentStep(out.states)?.stepId ?? null,
        }
      },
    })

    if (!res.ok) {
      if (res.code === "RUN_NOT_FOUND") return fail("NOT_FOUND", WORKFLOW_RUN_MESSAGE.runNotFound)
      if (res.code === "NOT_FOUND") return fail("NOT_FOUND", WORKFLOW_RUN_MESSAGE.stepNotFound)
      if (res.code === "STEP_LOCKED") return fail("STEP_LOCKED")
      if (res.code === "DUPLICATE_SUBMIT") return fail("DUPLICATE_SUBMIT")
      if (res.code === "NO_CANDIDATE") return fail("INVALID_PARAM", WORKFLOW_RUN_MESSAGE.stepNotAwaitingConfirm)
      return fail("INVALID_PARAM", WORKFLOW_RUN_MESSAGE.assetNotInStep)
    }

    return ok({ run: buildWorkflowRunDTO(res.run, dagNodes) })
  } catch (e) {
    return handleError(e)
  }
}
