import { NextRequest } from "next/server"
import { WORKFLOW_MESSAGE, WORKFLOW_RUN_MESSAGE } from "@moto/shared"
import {
  buildWorkflowRunDTO,
  normalizePublicInputSlots,
  parseUuidParam,
  parseWorkflowId,
} from "@moto/domain"
import { getPublishedSystemWorkflowById, getWorkflowRunWithTasks } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"
import { requireWorkflowAccess } from "@/lib/workflow-access"

/** GET /api/automation-workflows/[id]/runs/[runId]：读取运行详情与关联任务/产物（不存在严格返 404） */
export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string; runId: string }> },
) {
  try {
    const { id: rawId, runId: rawRunId } = await context.params
    const workflowId = parseWorkflowId(rawId)
    const runId = parseUuidParam(rawRunId)

    const session = await requireSession()
    await requireWorkflowAccess(session, workflowId)
    const wf = await getPublishedSystemWorkflowById(workflowId)
    if (!wf) return fail("NOT_FOUND", WORKFLOW_MESSAGE.workflowNotFound)

    const data = await getWorkflowRunWithTasks(session.tenantId, session.user.id, workflowId, runId)
    if (!data) return fail("NOT_FOUND", WORKFLOW_RUN_MESSAGE.runNotFound)

    const dagNodes = wf.steps.map((s) => ({
      id: s.id,
      dependsOn: s.dependsOn,
      inputSlots: normalizePublicInputSlots(s.inputSlots),
    }))

    return ok(
      {
        run: buildWorkflowRunDTO(data.run, dagNodes),
        tasks: data.tasks,
        assets: data.assets,
      },
      { headers: { "Cache-Control": "no-store" } },
    )
  } catch (e) {
    return handleError(e)
  }
}
