import { TENANT_MESSAGE } from "@moto/shared"
import { canManageOrgMembers } from "@moto/domain"
import { listOrgMembersWithUsage } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"

/**
 * GET /api/tenants/members（T18）
 * 查询当前机构席位概况、成员角色与本月积分消耗（designer / viewer 一律 403）。
 */
export async function GET() {
  try {
    const session = await requireSession()
    if (!canManageOrgMembers(session.user.tenantRole, session.user.role)) {
      return fail("FORBIDDEN", TENANT_MESSAGE.memberManageForbidden)
    }

    const data = await listOrgMembersWithUsage(session.tenantId)
    return ok(data, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return handleError(e)
  }
}
