import { NextRequest } from "next/server"
import { createTemplateForAdmin, listTemplatesForAdmin } from "@moto/db"
import { assertSameOrigin, handleError, ok } from "@/lib/api-response"
import { assertAdminTemplateMutation, parseAdminTemplateCreate, parseAdminTemplateList } from "@/lib/admin-template-input"
import { requireAdminSession } from "@/lib/session"

export async function GET(req: NextRequest) {
  try {
    const { page, pageSize } = parseAdminTemplateList({
      page: req.nextUrl.searchParams.get("page") ?? undefined,
      pageSize: req.nextUrl.searchParams.get("pageSize") ?? undefined,
    })
    const { tenantId } = await requireAdminSession()
    return ok(await listTemplatesForAdmin(tenantId, page, pageSize), { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    return handleError(error)
  }
}

export async function POST(req: NextRequest) {
  try {
    const input = parseAdminTemplateCreate(await req.json().catch(() => null))
    const { tenantId } = await requireAdminSession()
    assertSameOrigin(req)
    assertAdminTemplateMutation(await createTemplateForAdmin(tenantId, input))
    return ok({ id: input.id }, { status: 201 })
  } catch (error) {
    return handleError(error)
  }
}
