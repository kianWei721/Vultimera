import { NextRequest } from "next/server"
import { AppError } from "@moto/shared"
import {
  canManageOrgMembers,
  computeThreeTierCommissions,
  parseUuidParam,
  reconcileCommissions,
} from "@moto/domain"
import {
  listCommissionOrders,
  loadAttributionContext,
  persistCommissionOrders,
  settleMatureCommissionOrders,
} from "@moto/db"
import { ok, fail, handleError } from "@/lib/api-response"
import { requireSession } from "@/lib/session"

/** GET /api/distributors/orders：查询当前租户佣金单明细 */
export async function GET(req: NextRequest) {
  try {
    const session = await requireSession()
    if (!canManageOrgMembers(session.user.tenantRole, session.user.role)) {
      return fail("FORBIDDEN")
    }
    const orderRef = req.nextUrl.searchParams.get("orderRef")?.trim() || undefined
    const distributorId = req.nextUrl.searchParams.get("distributorId")?.trim() || undefined
    const orders = await listCommissionOrders(session.tenantId, { orderRef, distributorId })
    return ok({ orders }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return handleError(e)
  }
}

/**
 * POST /api/distributors/orders（T23）：
 *   - { action: "settle" }：批量解冻 T+7 已到期佣金单（frozen → settled）
 *   - { orderRef, buyerUserId, basePoints, ... }：计算并幂等落库三级佣金（含 D01/D02 反作弊与 D05 对账）
 */
export async function POST(req: NextRequest) {
  try {
    let raw: unknown
    try {
      raw = await req.json()
    } catch {
      throw new AppError("INVALID_PARAM")
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return fail("INVALID_PARAM")
    }
    const body = raw as Record<string, unknown>

    const session = await requireSession()
    if (!canManageOrgMembers(session.user.tenantRole, session.user.role)) {
      return fail("FORBIDDEN")
    }

    if (body.action === "settle") {
      const asOf =
        typeof body.asOf === "string" && !Number.isNaN(Date.parse(body.asOf))
          ? new Date(body.asOf)
          : new Date()
      const res = await settleMatureCommissionOrders(session.tenantId, asOf)
      return ok(res)
    }

    const orderRef = typeof body.orderRef === "string" ? body.orderRef.trim() : ""
    const buyerUserId = parseUuidParam(typeof body.buyerUserId === "string" ? body.buyerUserId : undefined)
    const basePoints = Number(body.basePoints)
    if (!orderRef || orderRef.length > 128 || !Number.isInteger(basePoints) || basePoints <= 0) {
      return fail("INVALID_PARAM")
    }

    const directCode =
      typeof body.directCode === "string" && body.directCode.trim()
        ? body.directCode.trim().toUpperCase()
        : null
    const buyerDeviceFp = typeof body.buyerDeviceFp === "string" ? body.buyerDeviceFp.trim() || null : null
    const buyerPayFp = typeof body.buyerPayFp === "string" ? body.buyerPayFp.trim() || null : null
    const orderedAt =
      typeof body.orderedAt === "string" && !Number.isNaN(Date.parse(body.orderedAt))
        ? new Date(body.orderedAt)
        : new Date()

    const ctx = await loadAttributionContext({
      tenantId: session.tenantId,
      buyerUserId,
      directCode,
    })

    const computed = computeThreeTierCommissions({
      orderRef,
      buyerUserId,
      basePoints,
      orderedAt,
      buyerDeviceFp,
      buyerPayFp,
      binding: ctx.binding,
      directDistributorId: ctx.directDistributorId,
      distributorsById: new Map(ctx.distributors.map((d) => [d.id, d])),
    })

    const saved = await persistCommissionOrders(session.tenantId, computed)
    const reconciliation = reconcileCommissions(computed)
    return ok({ orders: saved, reconciliation }, { status: 201 })
  } catch (e) {
    return handleError(e)
  }
}
