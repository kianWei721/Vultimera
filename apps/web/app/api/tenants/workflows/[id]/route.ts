import { NextRequest } from "next/server"
import { TENANT_MESSAGE, WORKFLOW_MESSAGE } from "@moto/shared"
import { canManageOrgMembers, parseWorkflowId } from "@moto/domain"
import { deleteTenantWorkflow } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"

/**
 * DELETE /api/tenants/workflows/[id]（T17 / T03）
 * 跨租户删除工作流在 app_rw + RLS 下不可见，严格返回 404 NOT_FOUND。
 */
export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const id = parseWorkflowId((await context.params).id)
    const session = await requireSession()
    if (!canManageOrgMembers(session.user.tenantRole, session.user.role)) {
      return fail("FORBIDDEN", TENANT_MESSAGE.workflowManageForbidden)
    }

    const deleted = await deleteTenantWorkflow(session.tenantId, id, session.user.id)
    if (!deleted) {
      return fail("NOT_FOUND", WORKFLOW_MESSAGE.workflowNotFound)
    }
    return ok({ deleted: true, id })
  } catch (e) {
    return handleError(e)
  }
}
