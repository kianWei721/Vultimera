import { NextRequest } from "next/server"
import { AppError, UPLOAD_MESSAGE, WORKFLOW_MESSAGE, WORKFLOW_RUN_MESSAGE } from "@moto/shared"
import {
  applyManualStepOverride,
  buildWorkflowRunDTO,
  currentStep,
  normalizePublicInputSlots,
  parseManualReferenceInput,
  parseStepIdParam,
  parseStoredRuntimeStates,
  parseWorkflowId,
} from "@moto/domain"
import { applyManualStepOverrideAtomic, getPublishedSystemWorkflowById } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"
import { requireWorkflowAccess } from "@/lib/workflow-access"

/**
 * POST /api/automation-workflows/[id]/steps/[stepId]/manual-reference（T10）
 * 支持 kind:manual 手工步骤与常规步骤手动上传/选库覆盖结果：不调模型、不扣积分，成功后本步 confirmed 并解锁下一步。
 */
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
    const input = parseManualReferenceInput(body)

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

    const res = await applyManualStepOverrideAtomic({
      tenantId: session.tenantId,
      userId: session.user.id,
      workflowId,
      stepId,
      workflowRunId: input.workflowRunId,
      slotId: input.slotId,
      assetId: input.assetId,
      url: input.url,
      computeOverride: (stored, override) => {
        const out = applyManualStepOverride(dagNodes, parseStoredRuntimeStates(stored), stepId, override)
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
      if (res.code === "ASSET_NOT_FOUND") return fail("NOT_FOUND", UPLOAD_MESSAGE.assetNotFound)
      if (res.code === "NOT_FOUND") return fail("NOT_FOUND", WORKFLOW_RUN_MESSAGE.stepNotFound)
      if (res.code === "STEP_LOCKED") return fail("STEP_LOCKED")
      return fail("DUPLICATE_SUBMIT")
    }

    return ok({
      run: buildWorkflowRunDTO(res.run, dagNodes),
      asset: res.asset,
      message:
        res.source === "asset_library"
          ? UPLOAD_MESSAGE.assetLibraryPicked
          : UPLOAD_MESSAGE.manualOverrideSuccess,
    })
  } catch (e) {
    return handleError(e)
  }
}
