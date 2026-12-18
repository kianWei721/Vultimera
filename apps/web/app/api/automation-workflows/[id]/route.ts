import { NextRequest } from "next/server"
import { WORKFLOW_MESSAGE } from "@moto/shared"
import { parseWorkflowId, toPublicWorkflowDTO } from "@moto/domain"
import { getPublishedSystemWorkflowById } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"

/**
 * GET /api/automation-workflows/[id]（T08）
 * 返回单条已发布系统工作流公开定义，不存在或未发布返回 404。
 */
export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id: rawId } = await context.params
    const id = parseWorkflowId(rawId)

    const row = await getPublishedSystemWorkflowById(id)
    if (!row) return fail("NOT_FOUND", WORKFLOW_MESSAGE.workflowNotFound)

    return ok(
      { workflow: toPublicWorkflowDTO(row) },
      { headers: { "Cache-Control": "no-store" } },
    )
  } catch (e) {
    return handleError(e)
  }
}
