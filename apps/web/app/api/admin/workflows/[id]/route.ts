import { NextRequest } from "next/server"
import { AppError, WORKFLOW_MESSAGE } from "@moto/shared"
import { parseAdminWorkflowUpdateInput, parseWorkflowId } from "@moto/domain"
import {
  deleteAdminWorkflow,
  getAdminWorkflowById,
  recordWorkflowAuditLog,
  updateAdminWorkflow,
} from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireAdminSession } from "@/lib/session"

type RouteCtx = { params: Promise<{ id: string }> }

function clientIp(req: NextRequest): string | null {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null
}

export async function GET(_req: NextRequest, context: RouteCtx) {
  try {
    const id = parseWorkflowId((await context.params).id)
    await requireAdminSession()

    const workflow = await getAdminWorkflowById(id)
    if (!workflow) return fail("NOT_FOUND", WORKFLOW_MESSAGE.workflowNotFound)
    return ok({ workflow }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return handleError(e)
  }
}

export async function PATCH(req: NextRequest, context: RouteCtx) {
  try {
    const id = parseWorkflowId((await context.params).id)
    let body: unknown
    try {
      body = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }
    const patch = parseAdminWorkflowUpdateInput(body)
    const session = await requireAdminSession()

    const result = await updateAdminWorkflow(id, patch)
    if (result.status === "not_found") return fail("NOT_FOUND", WORKFLOW_MESSAGE.workflowNotFound)
    if (result.status === "conflict") return fail("WORKFLOW_EXISTS", WORKFLOW_MESSAGE.stepIdConflict)

    await recordWorkflowAuditLog({
      tenantId: session.tenantId,
      userId: session.user.id,
      action: "workflow.update",
      target: id,
      ip: clientIp(req),
      detail: { updatedFields: Object.keys(patch) },
    })

    return ok({ workflow: result.workflow })
  } catch (e) {
    return handleError(e)
  }
}

export async function DELETE(req: NextRequest, context: RouteCtx) {
  try {
    const id = parseWorkflowId((await context.params).id)
    const session = await requireAdminSession()

    const deleted = await deleteAdminWorkflow(id)
    if (!deleted) return fail("NOT_FOUND", WORKFLOW_MESSAGE.workflowNotFound)

    await recordWorkflowAuditLog({
      tenantId: session.tenantId,
      userId: session.user.id,
      action: "workflow.delete",
      target: id,
      ip: clientIp(req),
    })

    return ok({ deleted: true, id })
  } catch (e) {
    return handleError(e)
  }
}
