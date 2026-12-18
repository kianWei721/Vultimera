import { NextRequest, NextResponse } from "next/server"
import { AppError, DISTRIBUTION_MESSAGE, TENANT_MESSAGE } from "@moto/shared"
import {
  canManageOrgMembers,
  parseRequestPayoutInput,
  pointsToPayoutCny,
  renderPayoutReconciliationCsv,
} from "@moto/domain"
import {
  listDistributorsWithStats,
  listPayoutRecords,
  requestDistributorPayoutAtomic,
} from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"

/**
 * GET /api/distributors/payouts[?format=csv]（T24）
 * 管理员查看/导出租户全部提现对账表；分销商查看本人提现记录。
 */
export async function GET(req: NextRequest) {
  try {
    const format = (req.nextUrl.searchParams.get("format") ?? "json").trim().toLowerCase()
    if (format !== "json" && format !== "csv") {
      return fail("INVALID_PARAM", TENANT_MESSAGE.invalidExportFormat)
    }

    const session = await requireSession()
    const isManager = canManageOrgMembers(session.user.tenantRole, session.user.role)
    let filterDistributorId: string | undefined

    if (!isManager) {
      if (format === "csv") return fail("FORBIDDEN")
      const dists = await listDistributorsWithStats(session.tenantId)
      const mine = dists.find((d) => d.userId === session.user.id)
      if (!mine) return ok({ payouts: [] })
      filterDistributorId = mine.id
    }

    const payouts = await listPayoutRecords(session.tenantId, {
      distributorId: filterDistributorId,
    })

    if (format === "csv") {
      const csv = renderPayoutReconciliationCsv(payouts)
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="distributor-payouts.csv"',
          "Cache-Control": "no-store",
        },
      })
    }

    return ok({ payouts }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return handleError(e)
  }
}

/**
 * POST /api/distributors/payouts（T24）
 * 分销商申请提现（≥100 积分；仅 T+7 解冻后的已结算佣金可提，冻结期内 422 拒绝）。
 */
export async function POST(req: NextRequest) {
  try {
    let raw: unknown
    try {
      raw = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }
    const input = parseRequestPayoutInput(raw)
    const session = await requireSession()

    // 仅平台/机构管理员测试回放时允许指定 asOf，普通用户强制使用服务器当前时间
    const now =
      input.asOf && canManageOrgMembers(session.user.tenantRole, session.user.role)
        ? input.asOf
        : new Date()

    const res = await requestDistributorPayoutAtomic({
      tenantId: session.tenantId,
      userId: session.user.id,
      points: input.points,
      cny: pointsToPayoutCny(input.points),
      now,
    })

    if (!res.ok) {
      if (res.reason === "NOT_DISTRIBUTOR") {
        return fail("NOT_FOUND", DISTRIBUTION_MESSAGE.distributorNotFound)
      }
      if (res.reason === "NOT_ACTIVE") {
        return fail("FORBIDDEN", DISTRIBUTION_MESSAGE.distributorNotActive)
      }
      return fail("PAYOUT_INSUFFICIENT_SETTLED")
    }

    return ok({ payout: res.payout, withdrawableAfter: res.withdrawableAfter }, { status: 201 })
  } catch (e) {
    return handleError(e)
  }
}
