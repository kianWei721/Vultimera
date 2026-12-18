import { NextRequest } from "next/server"
import { AppError, DISTRIBUTION_MESSAGE } from "@moto/shared"
import {
  buildDistributorShortLink,
  canManageOrgMembers,
  parseDistributorApplyInput,
} from "@moto/domain"
import { applyDistributorRecord, listDistributorsWithStats } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"

/** GET /api/distributors：查询分销商列表与佣金统计（管理员看全租户，普通用户只看本人分销档案） */
export async function GET() {
  try {
    const session = await requireSession()
    const all = await listDistributorsWithStats(session.tenantId)
    const isManager = canManageOrgMembers(session.user.tenantRole, session.user.role)
    const rows = isManager ? all : all.filter((d) => d.userId === session.user.id)
    return ok(
      {
        distributors: rows.map((d) => ({
          ...d,
          shortLink: buildDistributorShortLink(d.code),
        })),
      },
      { headers: { "Cache-Control": "no-store" } },
    )
  } catch (e) {
    return handleError(e)
  }
}

/** POST /api/distributors：当前登录用户申请入驻分销商 */
export async function POST(req: NextRequest) {
  try {
    let raw: unknown = {}
    const text = await req.text()
    if (text.trim()) {
      try {
        raw = JSON.parse(text)
      } catch {
        throw new AppError("INVALID_PARAM")
      }
    }
    const input = parseDistributorApplyInput(raw)
    const session = await requireSession()

    const res = await applyDistributorRecord({
      tenantId: session.tenantId,
      userId: session.user.id,
      parentCode: input.parentCode,
      deviceFp: input.deviceFp,
      payFp: input.payFp,
    })

    if (!res.ok) {
      if (res.reason === "ALREADY_APPLIED") {
        return fail("DUPLICATE_SUBMIT", DISTRIBUTION_MESSAGE.distributorAlreadyApplied)
      }
      return fail("NOT_FOUND", DISTRIBUTION_MESSAGE.distributorNotFound)
    }

    return ok(
      {
        distributor: {
          ...res.distributor,
          shortLink: buildDistributorShortLink(res.distributor.code),
        },
      },
      { status: 201 },
    )
  } catch (e) {
    return handleError(e)
  }
}
