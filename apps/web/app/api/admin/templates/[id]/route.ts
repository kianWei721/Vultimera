import { NextRequest } from "next/server"
import { deleteTemplateForAdmin, readTemplateForAdmin, updateTemplateForAdmin } from "@moto/db"
import { assertAdminTemplateMutation, parseAdminTemplateId, parseAdminTemplatePatch } from "@/lib/admin-template-input"
import { assertSameOrigin, fail, handleError, ok } from "@/lib/api-response"
import { requireAdminSession } from "@/lib/session"

type Context = { params: Promise<{ id: string }> }
const noStore = { headers: { "Cache-Control": "no-store" } }

export async function GET(_req: NextRequest, { params }: Context) {
  try {
    const id = parseAdminTemplateId((await params).id)
    const { tenantId, user } = await requireAdminSession()
    // 存储层在同一事务内读取模板并写入 auditLog，成功后才发送正文。
    const template = await readTemplateForAdmin({ tenantId, userId: user.id }, id)
    return template ? ok({ template }, noStore) : fail("NOT_FOUND", undefined, noStore)
  } catch (error) {
    const response = handleError(error)
    response.headers.set("Cache-Control", "no-store")
    return response
  }
}

export async function PATCH(req: NextRequest, { params }: Context) {
  try {
    const id = parseAdminTemplateId((await params).id)
    const input = parseAdminTemplatePatch(await req.json().catch(() => null))
    const { tenantId, user } = await requireAdminSession()
    assertSameOrigin(req)
    assertAdminTemplateMutation(await updateTemplateForAdmin({ tenantId, userId: user.id }, id, input))
    return ok({ id })
  } catch (error) {
    return handleError(error)
  }
}

export async function DELETE(req: NextRequest, { params }: Context) {
  try {
    const id = parseAdminTemplateId((await params).id)
    const { tenantId, user } = await requireAdminSession()
    assertSameOrigin(req)
    assertAdminTemplateMutation(await deleteTemplateForAdmin({ tenantId, userId: user.id }, id))
    return ok({ id })
  } catch (error) {
    return handleError(error)
  }
}
