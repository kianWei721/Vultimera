import { NextRequest } from "next/server"
import { ADMIN_MESSAGE, AppError } from "@moto/shared"
import { isValidAssetUuid, parseAdminUserUpdateInput } from "@moto/domain"
import { updateAdminUser } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireAdminSession } from "@/lib/session"

/** PATCH /api/admin/users/[id]：启停账号、开关使用权限及后台积分调整（严格写 adjust 账本） */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    let body: unknown
    try {
      body = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }
    const patch = parseAdminUserUpdateInput(body)
    const session = await requireAdminSession()

    const { id } = await context.params
    if (!isValidAssetUuid(id)) return fail("NOT_FOUND", ADMIN_MESSAGE.userNotFound)

    const res = await updateAdminUser({
      adminUserId: session.user.id,
      adminTenantId: session.tenantId,
      targetUserId: id,
      ...patch,
    })
    if (!res.ok) {
      if (res.reason === "USER_NOT_FOUND") return fail("NOT_FOUND", ADMIN_MESSAGE.userNotFound)
      return fail("INVALID_PARAM", ADMIN_MESSAGE.insufficientAdjustBalance)
    }
    return ok({ user: res.user })
  } catch (e) {
    return handleError(e)
  }
}
