import { NextRequest } from "next/server"
import { AppError, TENANT_MESSAGE } from "@moto/shared"
import {
  assertPromptSafe,
  canGenerateWithTenantRole,
  parseStepIdParam,
  parseWorkflowId,
  parseWorkflowStepGenerateInput,
} from "@moto/domain"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"
import { requireWorkflowAccess } from "@/lib/workflow-access"
import { dispatchWorkflowStepGenerate } from "@/lib/workflow-runner"

/**
 * POST /api/automation-workflows/[id]/steps/[stepId]/generate（T09）
 * 校验序：参数(400) → 鉴权(401) → 权限(403) → DAG锁定/并发锁(409) → 积分预扣(402) → 异步入队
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
    const input = parseWorkflowStepGenerateInput(body)
    if (input.prompt) assertPromptSafe(input.prompt)

    const session = await requireSession()
    if (!canGenerateWithTenantRole(session.user.tenantRole, session.user.role)) {
      return fail("FORBIDDEN", TENANT_MESSAGE.viewerGenerateForbidden)
    }
    await requireWorkflowAccess(session, workflowId)

    const idemKey = input.idemKey ?? req.headers.get("idempotency-key")?.trim() ?? null
    const data = await dispatchWorkflowStepGenerate({
      tenantId: session.tenantId,
      userId: session.user.id,
      workflowId,
      stepId,
      input,
      idemKey,
    })

    return ok(data)
  } catch (e) {
    return handleError(e)
  }
}
