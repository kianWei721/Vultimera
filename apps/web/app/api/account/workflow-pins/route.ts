import { NextRequest } from "next/server"
import { AppError } from "@moto/shared"
import { validateWorkflowPins } from "@moto/domain"
import {
  getPinnedWorkflowIds,
  listPublishedSystemWorkflows,
  setPinnedWorkflowIds,
} from "@moto/db"
import { ok, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"

/** GET /api/account/workflow-pins：读取常用置顶工作流列表 */
export async function GET() {
  try {
    const session = await requireSession()
    const workflowIds = await getPinnedWorkflowIds(session.tenantId)
    return ok({ workflowIds }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return handleError(e)
  }
}

/** PATCH /api/account/workflow-pins：更新置顶工作流（超出 6 个显式返 422，绝不静默截断） */
export async function PATCH(req: NextRequest) {
  try {
    let body: unknown
    try {
      body = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }
    const published = await listPublishedSystemWorkflows()
    const validIds = new Set(published.map((w) => w.id))
    const pins = validateWorkflowPins(body, validIds)

    const session = await requireSession()
    const saved = await setPinnedWorkflowIds(session.tenantId, pins)
    return ok({ workflowIds: saved })
  } catch (e) {
    return handleError(e)
  }
}
