import { revokeCdkey } from "@moto/db"
import { AppError } from "@moto/shared"
import { z } from "zod"
import { assertSameOrigin, handleError, ok } from "@/lib/api-response"
import { toCdkeyRecord } from "@/lib/cdkey"
import { requireAdminSession } from "@/lib/session"

export async function DELETE(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const id = z.string().uuid().safeParse((await context.params).id)
    if (!id.success) throw new AppError("INVALID_PARAM")
    const session = await requireAdminSession()
    assertSameOrigin(req)
    const record = await revokeCdkey(session.tenantId, id.data)
    if (!record) throw new AppError("NOT_FOUND")
    return ok({ record: toCdkeyRecord(record) }, { headers: { "Cache-Control": "private, no-store" } })
  } catch (error) {
    return handleError(error)
  }
}
