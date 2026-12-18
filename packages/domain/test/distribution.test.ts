import { describe, expect, it } from "vitest"
import {
  computeAttributionExpiry,
  computeThreeTierCommissions,
  reconcileCommissions,
  type DistributorNode,
} from "../src/distribution"

function makeChain(): Map<string, DistributorNode> {
  const d3: DistributorNode = {
    id: "d3",
    userId: "u-d3",
    code: "DIST-L3",
    level: 1,
    parentId: null,
    status: "active",
    rate: 0.15,
    settlementDays: 7,
    deviceFp: "dev-d3",
    payFp: "pay-d3",
  }
  const d2: DistributorNode = {
    id: "d2",
    userId: "u-d2",
    code: "DIST-L2",
    level: 2,
    parentId: "d3",
    status: "active",
    rate: 0.15,
    settlementDays: 7,
    deviceFp: "dev-d2",
    payFp: "pay-d2",
  }
  const d1: DistributorNode = {
    id: "d1",
    userId: "u-d1",
    code: "DIST-L1",
    level: 3,
    parentId: "d2",
    status: "active",
    rate: 0.15,
    settlementDays: 7,
    deviceFp: "dev-d1",
    payFp: "pay-d1",
  }
  return new Map([
    [d1.id, d1],
    [d2.id, d2],
    [d3.id, d3],
  ])
}

describe("T23 分销三级佣金结算与反作弊自测（PRD §12.4 D01–D05）", () => {
  it("D05：三级佣金 15% / 5% / 2% 计算与 T+7 冻结、对账差额为 0", () => {
    const chain = makeChain()
    const boundAt = new Date("2026-11-01T00:00:00.000Z")
    const orderedAt = new Date("2026-11-10T12:00:00.000Z")

    const items = computeThreeTierCommissions({
      orderRef: "ord-1001",
      buyerUserId: "u-buyer",
      basePoints: 1000,
      orderedAt,
      buyerDeviceFp: "dev-buyer",
      buyerPayFp: "pay-buyer",
      binding: {
        distributorId: "d1",
        buyerUserId: "u-buyer",
        boundAt,
        expiresAt: computeAttributionExpiry(boundAt),
      },
      distributorsById: chain,
    })

    expect(items).toHaveLength(3)
    expect(items.map((x) => [x.level, x.distributorId, x.commissionPts, x.status])).toEqual([
      [1, "d1", 150, "frozen"],
      [2, "d2", 50, "frozen"],
      [3, "d3", 20, "frozen"],
    ])
    // T+7 冻结截止
    expect(items[0]?.settleAt.toISOString()).toBe("2026-11-17T12:00:00.000Z")

    const recon = reconcileCommissions(items)
    expect(recon).toEqual({
      totalActivePts: 220,
      expectedActivePts: 220,
      canceledPts: 0,
      byLevelPts: { 1: 150, 2: 50, 3: 20 },
      diff: 0,
      balanced: true,
    })
  })

  it("D01：自买自返 → status=canceled, reason=self_purchase", () => {
    const chain = makeChain()
    const orderedAt = new Date("2026-11-10T00:00:00.000Z")
    const items = computeThreeTierCommissions({
      orderRef: "ord-self",
      buyerUserId: "u-d1",
      basePoints: 1000,
      orderedAt,
      binding: null,
      directDistributorId: "d1",
      distributorsById: chain,
    })

    expect(items[0]).toMatchObject({
      distributorId: "d1",
      level: 1,
      status: "canceled",
      reason: "self_purchase",
    })
  })

  it("D02：同设备指纹 → status=canceled, reason=same_device", () => {
    const chain = makeChain()
    const boundAt = new Date("2026-11-01T00:00:00.000Z")
    const items = computeThreeTierCommissions({
      orderRef: "ord-dev",
      buyerUserId: "u-buyer-2",
      basePoints: 1000,
      orderedAt: new Date("2026-11-05T00:00:00.000Z"),
      buyerDeviceFp: "dev-d1",
      binding: {
        distributorId: "d1",
        buyerUserId: "u-buyer-2",
        boundAt,
        expiresAt: computeAttributionExpiry(boundAt),
      },
      distributorsById: chain,
    })

    expect(items[0]).toMatchObject({
      distributorId: "d1",
      status: "canceled",
      reason: "same_device",
    })
    // 上级不同设备不受影响
    expect(items[1]?.status).toBe("frozen")
  })

  it("D03：归因超 30 天 → 无佣金", () => {
    const chain = makeChain()
    const boundAt = new Date("2026-10-01T00:00:00.000Z")
    const after31Days = new Date("2026-11-01T00:00:01.000Z")
    const items = computeThreeTierCommissions({
      orderRef: "ord-expired",
      buyerUserId: "u-buyer-3",
      basePoints: 2000,
      orderedAt: after31Days,
      binding: {
        distributorId: "d1",
        buyerUserId: "u-buyer-3",
        boundAt,
        expiresAt: computeAttributionExpiry(boundAt),
      },
      distributorsById: chain,
    })
    expect(items).toEqual([])
  })
})
