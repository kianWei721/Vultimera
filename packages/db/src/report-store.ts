/**
 * 经营报表数据库视图查询服务（T25）。
 *
 * 直接查询 0002_rls.sql 建好的两个视图：
 *   - v_margin_daily（按日/供应商/模型核算营收、成本、毛利、毛利率、延迟）
 *   - v_distributor_daily（按日/分销商/层级核算分销单数、已结与冻结佣金）
 * 同时查询底层原表合计作为对账校验基准（误差必须为 0）。
 */
import { Prisma } from "@prisma/client"
import { prisma } from "./client"

export interface AdminReportsQueryResult {
  marginDaily: Array<{
    day: string
    providerId: string
    modelId: string
    images: number
    costCny: number
    revenueCny: number
    grossProfitCny: number
    marginPct: number
    avgLatencyMs: number
  }>
  distributorDaily: Array<{
    day: string
    distributorId: string
    distributorCode: string
    displayName: string
    level: number
    orders: number
    basePoints: number
    commissionPts: number
    settledPts: number
    frozenPts: number
  }>
  tenantRanking: Array<{
    tenantId: string
    tenantName: string
    consumedPoints: number
    rechargeCny: number
    paidOrders: number
  }>
  rawControlTotals: {
    revenueCny: number
    costCny: number
    commissionPts: number
    rechargeCny: number
  }
}

/** 平台管理员全盘经营报表（查询 v_margin_daily + v_distributor_daily + 租户排行 + 原流水对账） */
export async function loadAdminBusinessReports(filter: {
  from: Date | null
  to: Date | null
}): Promise<AdminReportsQueryResult> {
  const dayStart = filter.from ?? new Date("2020-01-01T00:00:00.000Z")
  const dayEnd = filter.to ?? new Date("2100-01-01T00:00:00.000Z")

  const [marginRows, distRows, rawMargin, rawCommission, rawRecharge, tenantConsumed, tenantRecharges] =
    await Promise.all([
      prisma.$queryRaw<
        Array<{
          day: Date
          provider_id: string
          model_id: string
          images: bigint | number | string
          cost_cny: Prisma.Decimal | string | number
          revenue_cny: Prisma.Decimal | string | number
          gross_profit_cny: Prisma.Decimal | string | number
          margin_pct: Prisma.Decimal | string | number | null
          avg_latency_ms: Prisma.Decimal | string | number | null
        }>
      >`
        SELECT
          day,
          provider_id,
          model_id,
          SUM(images)::bigint AS images,
          SUM(cost_cny) AS cost_cny,
          SUM(revenue_cny) AS revenue_cny,
          SUM(gross_profit_cny) AS gross_profit_cny,
          ROUND(
            (SUM(revenue_cny) - SUM(cost_cny)) / NULLIF(SUM(revenue_cny), 0) * 100,
            2
          ) AS margin_pct,
          ROUND(AVG(avg_latency_ms)) AS avg_latency_ms
        FROM v_margin_daily
        WHERE day >= date_trunc('day', ${dayStart}::timestamptz)
          AND day <  date_trunc('day', ${dayEnd}::timestamptz)
        GROUP BY day, provider_id, model_id
        ORDER BY day DESC, provider_id ASC, model_id ASC
      `,
      prisma.$queryRaw<
        Array<{
          day: Date
          distributor_id: string
          level: number
          orders: bigint | number | string
          base_points: bigint | number | string
          commission_pts: bigint | number | string
          settled_pts: bigint | number | string
          frozen_pts: bigint | number | string
        }>
      >`
        SELECT
          day,
          distributor_id,
          level,
          SUM(orders)::bigint AS orders,
          SUM(base_points)::bigint AS base_points,
          SUM(commission_pts)::bigint AS commission_pts,
          SUM(settled_pts)::bigint AS settled_pts,
          SUM(frozen_pts)::bigint AS frozen_pts
        FROM v_distributor_daily
        WHERE day >= date_trunc('day', ${dayStart}::timestamptz)
          AND day <  date_trunc('day', ${dayEnd}::timestamptz)
        GROUP BY day, distributor_id, level
        ORDER BY day DESC, commission_pts DESC
      `,
      prisma.$queryRaw<Array<{ rev: string | null; cost: string | null }>>`
        SELECT
          COALESCE(SUM(sell_points) / 10.0, 0)::text AS rev,
          COALESCE(SUM(cost_cny), 0)::text AS cost
        FROM generation_costs
        WHERE date_trunc('day', created_at) >= date_trunc('day', ${dayStart}::timestamptz)
          AND date_trunc('day', created_at) <  date_trunc('day', ${dayEnd}::timestamptz)
      `,
      prisma.$queryRaw<Array<{ pts: bigint | string | null }>>`
        SELECT COALESCE(SUM(commission_pts), 0)::bigint AS pts
        FROM commission_orders
        WHERE date_trunc('day', created_at) >= date_trunc('day', ${dayStart}::timestamptz)
          AND date_trunc('day', created_at) <  date_trunc('day', ${dayEnd}::timestamptz)
      `,
      prisma.$queryRaw<Array<{ cny: bigint | string | null }>>`
        SELECT COALESCE(SUM(amount_cny), 0)::bigint AS cny
        FROM recharge_orders
        WHERE status = 'paid'
          AND created_at >= ${dayStart}
          AND created_at <  ${dayEnd}
      `,
      prisma.$queryRaw<Array<{ tenant_id: string; consumed: bigint | string | null }>>`
        SELECT tenant_id, COALESCE(SUM(-delta), 0)::bigint AS consumed
        FROM credit_ledger
        WHERE kind = 'consume'
          AND created_at >= ${dayStart}
          AND created_at <  ${dayEnd}
        GROUP BY tenant_id
      `,
      prisma.$queryRaw<
        Array<{ tenant_id: string; recharge_cny: bigint | string | null; paid_orders: bigint | string | null }>
      >`
        SELECT
          tenant_id,
          COALESCE(SUM(amount_cny), 0)::bigint AS recharge_cny,
          COUNT(*)::bigint AS paid_orders
        FROM recharge_orders
        WHERE status = 'paid'
          AND created_at >= ${dayStart}
          AND created_at <  ${dayEnd}
        GROUP BY tenant_id
      `,
    ])

  // 补充分销商与租户名称元数据
  const distIds = [...new Set(distRows.map((d) => d.distributor_id))]
  const distMeta = distIds.length
    ? await prisma.distributor.findMany({
        where: { id: { in: distIds } },
        select: { id: true, code: true, userId: true },
      })
    : []
  const distUserIds = distMeta.map((d) => d.userId).filter((x): x is string => Boolean(x))
  const distUsers = distUserIds.length
    ? await prisma.user.findMany({
        where: { id: { in: distUserIds } },
        select: { id: true, nickname: true, email: true, phone: true },
      })
    : []
  const userNameMap = new Map(
    distUsers.map((u) => [u.id, u.nickname?.trim() || u.email || u.phone || u.id]),
  )
  const distInfoMap = new Map(
    distMeta.map((d) => [
      d.id,
      {
        code: d.code,
        displayName: (d.userId ? userNameMap.get(d.userId) : null) ?? d.code,
      },
    ]),
  )

  const tenantIds = [
    ...new Set([
      ...tenantConsumed.map((x) => x.tenant_id),
      ...tenantRecharges.map((x) => x.tenant_id),
    ]),
  ]
  const tenants = tenantIds.length
    ? await prisma.tenant.findMany({
        where: { id: { in: tenantIds } },
        select: { id: true, name: true },
      })
    : []
  const tenantNameMap = new Map(tenants.map((t) => [t.id, t.name]))

  const consumedMap = new Map(tenantConsumed.map((x) => [x.tenant_id, Number(x.consumed ?? 0)]))
  const rechargeMap = new Map(
    tenantRecharges.map((x) => [
      x.tenant_id,
      { cny: Number(x.recharge_cny ?? 0), orders: Number(x.paid_orders ?? 0) },
    ]),
  )

  const tenantRanking = tenantIds
    .map((tid) => ({
      tenantId: tid,
      tenantName: tenantNameMap.get(tid) ?? tid,
      consumedPoints: consumedMap.get(tid) ?? 0,
      rechargeCny: rechargeMap.get(tid)?.cny ?? 0,
      paidOrders: rechargeMap.get(tid)?.orders ?? 0,
    }))
    .sort((a, b) => b.rechargeCny - a.rechargeCny || b.consumedPoints - a.consumedPoints)

  return {
    marginDaily: marginRows.map((r) => ({
      day: r.day.toISOString().slice(0, 10),
      providerId: r.provider_id,
      modelId: r.model_id,
      images: Number(r.images),
      costCny: Number(r.cost_cny),
      revenueCny: Number(r.revenue_cny),
      grossProfitCny: Number(r.gross_profit_cny),
      marginPct: Number(r.margin_pct ?? 0),
      avgLatencyMs: Number(r.avg_latency_ms ?? 0),
    })),
    distributorDaily: distRows.map((d) => {
      const info = distInfoMap.get(d.distributor_id)
      return {
        day: d.day.toISOString().slice(0, 10),
        distributorId: d.distributor_id,
        distributorCode: info?.code ?? "",
        displayName: info?.displayName ?? d.distributor_id,
        level: d.level,
        orders: Number(d.orders),
        basePoints: Number(d.base_points),
        commissionPts: Number(d.commission_pts),
        settledPts: Number(d.settled_pts),
        frozenPts: Number(d.frozen_pts),
      }
    }),
    tenantRanking,
    rawControlTotals: {
      revenueCny: Number(rawMargin[0]?.rev ?? 0),
      costCny: Number(rawMargin[0]?.cost ?? 0),
      commissionPts: Number(rawCommission[0]?.pts ?? 0),
      rechargeCny: Number(rawRecharge[0]?.cny ?? 0),
    },
  }
}
