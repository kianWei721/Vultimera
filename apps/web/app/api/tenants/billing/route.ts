import { NextRequest, NextResponse } from "next/server"
import { TENANT_MESSAGE } from "@moto/shared"
import {
  buildTenantMonthlyStatement,
  canManageOrgMembers,
  parseBillingMonth,
  renderMonthlyStatementCsv,
} from "@moto/domain"
import { loadTenantBillingSnapshot } from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"

/**
 * GET /api/tenants/billing?month=YYYY-MM&format=json|csv（T19）
 * 校验顺序：参数(400) → 鉴权(401) → 机构管理权限(403) → 实时从 credit_ledger 复算月账单。
 */
export async function GET(req: NextRequest) {
  try {
    const rawMonth = req.nextUrl.searchParams.get("month")
    const rawFormat = (req.nextUrl.searchParams.get("format") ?? "json").trim().toLowerCase()
    if (rawFormat !== "json" && rawFormat !== "csv") {
      return fail("INVALID_PARAM", TENANT_MESSAGE.invalidExportFormat)
    }
    const period = parseBillingMonth(rawMonth)

    const session = await requireSession()
    if (!canManageOrgMembers(session.user.tenantRole, session.user.role)) {
      return fail("FORBIDDEN", TENANT_MESSAGE.billingForbidden)
    }

    const snapshot = await loadTenantBillingSnapshot({
      tenantId: session.tenantId,
      periodStart: period.start,
      periodEnd: period.end,
    })
    if (!snapshot) return fail("NOT_FOUND")

    const statement = buildTenantMonthlyStatement({
      tenantId: snapshot.tenantId,
      tenantName: snapshot.tenantName,
      period,
      openingBalance: snapshot.openingBalance,
      currentBalance: snapshot.currentBalance,
      currentFrozen: snapshot.currentFrozen,
      members: snapshot.members,
      ledgerEntries: snapshot.ledgerEntries,
    })

    if (rawFormat === "csv") {
      const csv = renderMonthlyStatementCsv(statement)
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="billing-${statement.month}.csv"`,
          "Cache-Control": "no-store",
        },
      })
    }

    return ok({ billing: statement }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return handleError(e)
  }
}
