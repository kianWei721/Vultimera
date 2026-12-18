import { NextRequest } from "next/server"
import { AppError } from "@moto/shared"
import { parseAdminUserListInput } from "@moto/domain"
import { listAdminUsersPage } from "@moto/db"
import { ok, handleError } from "@/lib/api-response"
import { requireAdminSession } from "@/lib/session"

/** GET /api/admin/users（分页参数 page/pageSize，上限 100） */
export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams
    const input = parseAdminUserListInput({
      page: sp.get("page") ?? undefined,
      pageSize: sp.get("pageSize") ?? undefined,
      search: sp.get("search") ?? undefined,
      status: sp.get("status") ?? undefined,
    })
    await requireAdminSession()
    const data = await listAdminUsersPage(input)
    return ok(data, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return handleError(e)
  }
}

/** POST /api/admin/users（PRD §4.3.1 契约：分页客户列表；普通用户严格返 403「没有后台访问权限。」） */
export async function POST(req: NextRequest) {
  try {
    const raw = await req.text()
    let body: unknown = {}
    if (raw.trim()) {
      try {
        body = JSON.parse(raw)
      } catch {
        throw new AppError("INVALID_PARAM")
      }
    }
    const input = parseAdminUserListInput(body)
    await requireAdminSession()
    const data = await listAdminUsersPage(input)
    return ok(data, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return handleError(e)
  }
}
