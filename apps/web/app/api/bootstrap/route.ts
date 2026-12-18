import { NextRequest } from "next/server"
import { ok, fail, handleError } from "@/lib/api-response"
import { resolveSession } from "@/lib/session"
import { buildBootstrapPayload, buildModelCatalogFromRoutes, parseBootstrapView } from "@moto/domain"
import { listPublicGenerateTemplates, listPublicModelRoutes, listPublicSystemWorkflows, listRecentUserTasks } from "@moto/db"

/**
 * 全站初始化（T04 / T05 补齐用户最近任务与产物快照）。
 *
 * 按 view（generate / assets / minimal / full）增量裁剪：
 *   - 未登录：仅返回公开常量，不返回模型线路明细、模板或工作流定义
 *   - 已登录：按视图按需查库，显式排除服务端隐藏提示词与上游线路成本字段
 */
export async function GET(req: NextRequest) {
  try {
    const view = parseBootstrapView(req.nextUrl.searchParams.get("view"))
    if (!view) return fail("INVALID_PARAM")

    const session = await resolveSession()
    if (!session.authenticated) {
      return ok(buildBootstrapPayload({ view, user: null }), {
        headers: { "Cache-Control": "no-store" },
      })
    }

    const needModels = view === "generate" || view === "full"
    const needWorkflows = view === "full"
    const needSnapshot = view !== "minimal"

    const [routeRows, workflows, recent, templates] = await Promise.all([
      needModels ? listPublicModelRoutes() : Promise.resolve(undefined),
      needWorkflows ? listPublicSystemWorkflows() : Promise.resolve(undefined),
      needSnapshot ? listRecentUserTasks(session.tenantId, session.user.id) : Promise.resolve(undefined),
      needModels ? listPublicGenerateTemplates() : Promise.resolve(undefined),
    ])

    const models = routeRows ? buildModelCatalogFromRoutes(routeRows) : undefined

    return ok(
      buildBootstrapPayload({
        view,
        user: session.user,
        models,
        workflows,
        templates,
        snapshot: recent ? { tasks: recent.tasks, assets: recent.assets } : undefined,
      }),
      { headers: { "Cache-Control": "no-store" } },
    )
  } catch (e) {
    return handleError(e)
  }
}
