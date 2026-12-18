import { NextRequest } from "next/server"
import { buildAutomationWorkflowsPayload } from "@moto/domain"
import { listPublishedSystemWorkflows } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { resolveSession } from "@/lib/session"

/**
 * GET /api/automation-workflows（T08）
 * 返回全部已发布系统工作流与步骤公开元数据，物理剔除服务端隐藏提示词与三段候选池。
 */
export async function GET(req: NextRequest) {
  try {
    const rawSearch = req.nextUrl.searchParams.get("search")
    const search = rawSearch?.trim() || undefined
    if (search && search.length > 80) return fail("INVALID_PARAM")

    const [session, workflows] = await Promise.all([
      resolveSession(),
      listPublishedSystemWorkflows(search),
    ])

    return ok(buildAutomationWorkflowsPayload(workflows, session.authenticated), {
      headers: { "Cache-Control": "no-store" },
    })
  } catch (e) {
    return handleError(e)
  }
}
