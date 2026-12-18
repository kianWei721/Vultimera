import { NextRequest } from "next/server"
import { WORKFLOW_MESSAGE } from "@moto/shared"
import {
  buildWorkflowRunDTO,
  currentStep,
  normalizePublicInputSlots,
  parseWorkflowId,
  resolveRuntimeStepStates,
} from "@moto/domain"
import { createWorkflowRunRecord, getPublishedSystemWorkflowById } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"
import { requireWorkflowAccess } from "@/lib/workflow-access"

/** POST /api/automation-workflows/[id]/runs：发起新的工作流运行（T09） */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const workflowId = parseWorkflowId((await context.params).id)
    const rawBody = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const title =
      typeof rawBody?.title === "string" && rawBody.title.trim()
        ? rawBody.title.trim().slice(0, 60)
        : null

    const session = await requireSession()
    await requireWorkflowAccess(session, workflowId)
    const wf = await getPublishedSystemWorkflowById(workflowId)
    if (!wf) return fail("NOT_FOUND", WORKFLOW_MESSAGE.workflowNotFound)

    const dagNodes = wf.steps.map((s) => ({
      id: s.id,
      dependsOn: s.dependsOn,
      inputSlots: normalizePublicInputSlots(s.inputSlots),
    }))
    const initialStates = resolveRuntimeStepStates(dagNodes, {})
    const first = currentStep(initialStates)

    const created = await createWorkflowRunRecord({
      tenantId: session.tenantId,
      userId: session.user.id,
      workflowId: wf.id,
      title,
      currentStepId: first?.stepId ?? null,
      initialStepStates: initialStates,
    })

    return ok({ run: buildWorkflowRunDTO(created, dagNodes) }, { status: 201 })
  } catch (e) {
    return handleError(e)
  }
}
