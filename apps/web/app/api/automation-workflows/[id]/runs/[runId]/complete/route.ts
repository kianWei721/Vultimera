import { NextRequest } from "next/server"
import { AppError, WORKFLOW_MESSAGE, WORKFLOW_RUN_MESSAGE } from "@moto/shared"
import {
  buildWorkflowRunDTO,
  isWorkflowComplete,
  normalizePublicInputSlots,
  parseStoredRuntimeStates,
  parseUuidParam,
  parseWorkflowCompleteInput,
  parseWorkflowId,
  resolveRuntimeStepStates,
} from "@moto/domain"
import { completeWorkflowRunAtomic, getPublishedSystemWorkflowById } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"
import { requireWorkflowAccess } from "@/lib/workflow-access"

/** POST /api/automation-workflows/[id]/runs/[runId]/complete：全部步骤确认后归档命名文件夹 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string; runId: string }> },
) {
  try {
    const { id: rawId, runId: rawRunId } = await context.params
    const workflowId = parseWorkflowId(rawId)
    const runId = parseUuidParam(rawRunId)

    let body: unknown
    try {
      body = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }
    const { title } = parseWorkflowCompleteInput(body)

    const session = await requireSession()
    await requireWorkflowAccess(session, workflowId)
    const wf = await getPublishedSystemWorkflowById(workflowId)
    if (!wf) return fail("NOT_FOUND", WORKFLOW_MESSAGE.workflowNotFound)

    const dagNodes = wf.steps.map((s) => ({
      id: s.id,
      dependsOn: s.dependsOn,
      inputSlots: normalizePublicInputSlots(s.inputSlots),
    }))

    const result = await completeWorkflowRunAtomic({
      tenantId: session.tenantId,
      userId: session.user.id,
      workflowId,
      workflowRunId: runId,
      title,
      checkComplete: (stored) =>
        isWorkflowComplete(resolveRuntimeStepStates(dagNodes, parseStoredRuntimeStates(stored))),
    })

    if (!result.ok) {
      if (result.reason === "RUN_NOT_FOUND") {
        return fail("NOT_FOUND", WORKFLOW_RUN_MESSAGE.runNotFound)
      }
      return fail("STEP_LOCKED", WORKFLOW_RUN_MESSAGE.workflowNotComplete)
    }

    return ok({ run: buildWorkflowRunDTO(result.run, dagNodes), folder: result.folder })
  } catch (e) {
    return handleError(e)
  }
}
