import { NextRequest } from "next/server"
import { AppError } from "@moto/shared"
import { parseAdminAnnouncementInput } from "@moto/domain"
import { createAnnouncement, listAnnouncements } from "@moto/db"
import { ok, handleError } from "@/lib/api-response"
import { requireAdminSession } from "@/lib/session"

/** GET /api/admin/announcements：查看历史公告版本 */
export async function GET() {
  try {
    await requireAdminSession()
    const announcements = await listAnnouncements()
    return ok({ announcements }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return handleError(e)
  }
}

/** POST /api/admin/announcements：发布新版本公告（版本号自动递增） */
export async function POST(req: NextRequest) {
  try {
    let body: unknown
    try {
      body = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }
    const input = parseAdminAnnouncementInput(body)
    const session = await requireAdminSession()

    const announcement = await createAnnouncement({
      adminUserId: session.user.id,
      adminTenantId: session.tenantId,
      ...input,
    })
    return ok({ announcement }, { status: 201 })
  } catch (e) {
    return handleError(e)
  }
}
