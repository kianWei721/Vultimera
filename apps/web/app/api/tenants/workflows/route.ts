import { NextRequest } from "next/server"
import { AppError, TENANT_MESSAGE, WORKFLOW_MESSAGE } from "@moto/shared"
import { canManageOrgMembers, parseWorkflowId } from "@moto/domain"
import { createTenantWorkflow, listTenantWorkflows } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"

/** GET /api/tenants/workflows：查询当前租户自定义工作流列表（严格 withTenant + RLS） */
export async function GET() {
  try {
    const session = await requireSession()
    const workflows = await listTenantWorkflows(session.tenantId)
    return ok({ workflows }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return handleError(e)
  }
}

/** POST /api/tenants/workflows：创建当前租户自定义工作流（参数 → 鉴权 → 租户角色 → 入库） */
export async function POST(req: NextRequest) {
  try {
    let raw: unknown
    try {
      raw = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return fail("INVALID_PARAM")
    }
    const body = raw as Record<string, unknown>
    const id = parseWorkflowId(typeof body.id === "string" ? body.id : "")
    const title = typeof body.title === "string" ? body.title.trim() : ""
    if (!title || title.length > 80) {
      return fail("INVALID_PARAM", WORKFLOW_MESSAGE.titleRequired)
    }
    const status = body.status === "published" ? "published" : "draft"
    const rawSteps = Array.isArray(body.steps) ? body.steps : []
    const steps =
      rawSteps.length > 0
        ? rawSteps.map((item, idx) => {
            if (!item || typeof item !== "object" || Array.isArray(item)) {
              throw new AppError("INVALID_PARAM")
            }
            const s = item as Record<string, unknown>
            const stepId = typeof s.id === "string" && s.id.trim() ? s.id.trim() : `${id}-step-${idx + 1}`
            const stepTitle = typeof s.title === "string" ? s.title.trim() : ""
            if (!stepTitle) throw new AppError("INVALID_PARAM", WORKFLOW_MESSAGE.stepTitleRequired)
            return {
              id: stepId,
              seq: idx + 1,
              sequenceLabel: `步骤 ${idx + 1}`,
              title: stepTitle,
              visiblePrompt: typeof s.visiblePrompt === "string" ? s.visiblePrompt : "",
              stepKind: (s.stepKind === "manual" ? "manual" : "generate") as "generate" | "manual",
              modelId: typeof s.modelId === "string" && s.modelId.trim() ? s.modelId.trim() : "gemini-nano-banana-2",
              modelRouteId:
                typeof s.modelRouteId === "string" && s.modelRouteId.trim() ? s.modelRouteId.trim() : "beauty-main",
              aspectRatio: typeof s.aspectRatio === "string" && s.aspectRatio.trim() ? s.aspectRatio.trim() : "3:4",
              imageSize: typeof s.imageSize === "string" && s.imageSize.trim() ? s.imageSize.trim() : "2K",
              generateCount:
                typeof s.generateCount === "number" && Number.isInteger(s.generateCount) && s.generateCount >= 1
                  ? Math.min(4, s.generateCount)
                  : 1,
              dependsOn: Array.isArray(s.dependsOn)
                ? s.dependsOn.filter((d): d is string => typeof d === "string")
                : [],
            }
          })
        : [
            {
              id: `${id}-step-1`,
              seq: 1,
              sequenceLabel: "步骤 1",
              title: title,
              visiblePrompt: "",
              stepKind: "generate" as const,
              modelId: "gemini-nano-banana-2",
              modelRouteId: "beauty-main",
              aspectRatio: "3:4",
              imageSize: "2K",
              generateCount: 1,
              dependsOn: [],
            },
          ]

    const session = await requireSession()
    if (!canManageOrgMembers(session.user.tenantRole, session.user.role)) {
      return fail("FORBIDDEN", TENANT_MESSAGE.workflowManageForbidden)
    }

    const res = await createTenantWorkflow({
      tenantId: session.tenantId,
      actorUserId: session.user.id,
      id,
      title,
      subtitle: typeof body.subtitle === "string" ? body.subtitle.trim() || null : null,
      summary: typeof body.summary === "string" ? body.summary.trim() || null : null,
      status,
      steps,
    })
    if (res.status === "conflict") {
      return fail("WORKFLOW_EXISTS")
    }
    return ok({ workflow: res.workflow }, { status: 201 })
  } catch (e) {
    return handleError(e)
  }
}
