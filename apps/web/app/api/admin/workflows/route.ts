import { NextRequest } from "next/server"
import { AppError, WORKFLOW_MESSAGE } from "@moto/shared"
import {
  parseAdminWorkflowCreateInput,
  parseAdminWorkflowListQuery,
} from "@moto/domain"
import {
  createAdminWorkflow,
  listAdminWorkflows,
  recordWorkflowAuditLog,
} from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireAdminSession } from "@/lib/session"

function clientIp(req: NextRequest): string | null {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null
}

/**
 * GET /api/admin/workflows（T08）
 * 校验顺序：参数 → 鉴权 → 管理员权限
 */
export async function GET(req: NextRequest) {
  try {
    const query = parseAdminWorkflowListQuery({
      status: req.nextUrl.searchParams.get("status"),
      search: req.nextUrl.searchParams.get("search"),
    })
    await requireAdminSession()

    const workflows = await listAdminWorkflows(query)
    return ok(
      { total: workflows.length, workflows },
      { headers: { "Cache-Control": "no-store" } },
    )
  } catch (e) {
    return handleError(e)
  }
}

/**
 * POST /api/admin/workflows（T08）
 * 校验顺序：参数（含 DAG 环检测）→ 鉴权 → 管理员权限 → 事务入库
 */
export async function POST(req: NextRequest) {
  try {
    let body: unknown
    try {
      body = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }
    const input = parseAdminWorkflowCreateInput(body)
    const session = await requireAdminSession()

    const result = await createAdminWorkflow(input)
    if (result.status === "conflict") {
      return fail(
        "WORKFLOW_EXISTS",
        result.reason === "step_id" ? WORKFLOW_MESSAGE.stepIdConflict : undefined,
      )
    }

    await recordWorkflowAuditLog({
      tenantId: session.tenantId,
      userId: session.user.id,
      action: "workflow.create",
      target: result.workflow.id,
      ip: clientIp(req),
      detail: { title: result.workflow.title, stepCount: result.workflow.stepCount },
    })

    return ok({ workflow: result.workflow }, { status: 201 })
  } catch (e) {
    return handleError(e)
  }
}
