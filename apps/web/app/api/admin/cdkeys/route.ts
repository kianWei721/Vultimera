import { createCdkeyBatch, listAdminCdkeys } from "@moto/db"
import { AppError, CDKEY_COPY } from "@moto/shared"
import { assertSameOrigin, handleError, ok } from "@/lib/api-response"
import { buildCdkeyCsv, parseCdkeyBatch, toCdkeyRecord } from "@/lib/cdkey"
import { requireAdminSession } from "@/lib/session"

const noStore = { "Cache-Control": "private, no-store" }

export async function GET(req: Request) {
  try {
    const params = new URL(req.url).searchParams
    const batchId = params.get("batchId") ?? undefined
    const format = params.get("format")
    if ((batchId !== undefined && !/^[a-zA-Z0-9_-]{1,80}$/.test(batchId)) || (format !== null && (format !== "csv" || !batchId))) {
      throw new AppError("INVALID_PARAM")
    }
    const session = await requireAdminSession()
    const records = (await listAdminCdkeys(session.tenantId, batchId)).map(toCdkeyRecord)
    if (format !== "csv") return ok({ records }, { headers: noStore })
    if (!records.length) throw new AppError("NOT_FOUND")
    return new Response(buildCdkeyCsv(records), {
      headers: {
        ...noStore,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="cdkeys-${batchId}.csv"`,
      },
    })
  } catch (error) {
    return handleError(error)
  }
}

export async function POST(req: Request) {
  try {
    if (req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      throw new AppError("INVALID_PARAM")
    }
    const input = parseCdkeyBatch(await req.json().catch(() => null))
    const session = await requireAdminSession()
    assertSameOrigin(req)
    const batchId = await createCdkeyBatch(session.tenantId, input)
    if (!batchId) throw new AppError("NOT_FOUND", CDKEY_COPY.unknownWorkflows)
    const records = (await listAdminCdkeys(session.tenantId, batchId)).map(toCdkeyRecord)
    return ok({ batchId, records }, { status: 201, headers: noStore })
  } catch (error) {
    return handleError(error)
  }
}
