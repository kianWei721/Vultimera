import { NextRequest } from "next/server"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"
import { GENERATE_MESSAGE } from "@moto/shared"
import { getTaskWithAssets } from "@moto/db"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * 查询单条生成任务状态与结果（T05，供前端 7 态轮询）。
 * 不存在严格返回 404。
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params
    const session = await requireSession()

    if (!UUID_RE.test(id)) {
      return fail("NOT_FOUND", GENERATE_MESSAGE.taskNotFound)
    }

    const task = await getTaskWithAssets(session.tenantId, session.user.id, id)
    if (!task) {
      return fail("NOT_FOUND", GENERATE_MESSAGE.taskNotFound)
    }

    return ok({ task }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return handleError(e)
  }
}
