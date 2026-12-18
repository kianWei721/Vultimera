import { describe, expect, it } from "vitest"
import { AppError } from "@moto/shared"
import {
  computeWithdrawableBalance,
  parseRequestPayoutInput,
  renderPayoutReconciliationCsv,
  resolveNextPayoutStatus,
} from "../src/payout"

describe("T24 提现 T+7 冻结、审核→打款状态机与对账导出", () => {
  it("D04：T+6 处于冻结期可提为 0；T+8 解冻后可提且扣除已打款与审批中不出现负值", () => {
    const orderedAt = new Date("2026-11-01T00:00:00.000Z")
    const settleAt = new Date("2026-11-08T00:00:00.000Z") // T+7
    const commissions = [{ status: "frozen", commissionPts: 250, settleAt }]

    // T+6
    const t6 = new Date(orderedAt.getTime() + 6 * 86400_000)
    const balT6 = computeWithdrawableBalance({ commissions, payouts: [], now: t6 })
    expect(balT6.withdrawablePoints).toBe(0)
    expect(balT6.frozenUnmaturedPoints).toBe(250)

    // T+8
    const t8 = new Date(orderedAt.getTime() + 8 * 86400_000)
    const balT8 = computeWithdrawableBalance({
      commissions,
      payouts: [
        { status: "paid", points: 100 },
        { status: "requested", points: 50 },
        { status: "rejected", points: 999 },
      ],
      now: t8,
    })
    expect(balT8.settledPoints).toBe(250)
    expect(balT8.paidPoints).toBe(100)
    expect(balT8.pendingPoints).toBe(50)
    expect(balT8.withdrawablePoints).toBe(100)
  })

  it("最低 100 积分校验，未审核直接打款抛 409", () => {
    expect(() => parseRequestPayoutInput({ points: 99 })).toThrow(AppError)
    expect(parseRequestPayoutInput({ points: 100 }).points).toBe(100)

    expect(resolveNextPayoutStatus("requested", "approve")).toBe("approved")
    expect(resolveNextPayoutStatus("approved", "pay")).toBe("paid")
    expect(resolveNextPayoutStatus("requested", "reject")).toBe("rejected")

    let err: unknown
    try {
      resolveNextPayoutStatus("requested", "pay")
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(AppError)
    expect((err as AppError).status).toBe(409)
    expect((err as AppError).code).toBe("PAYOUT_STATE_CONFLICT")
  })

  it("对账 CSV 包含 UTF-8 BOM 与已打款合计行", () => {
    const csv = renderPayoutReconciliationCsv([
      {
        id: "p1",
        distributorCode: "DIST-AAA",
        displayName: "Alice",
        points: 200,
        cny: 20,
        status: "paid",
        createdAt: "2026-11-10T00:00:00.000Z",
        reviewedAt: "2026-11-10T01:00:00.000Z",
        paidAt: "2026-11-10T02:00:00.000Z",
      },
    ])
    expect(csv.startsWith("\uFEFF")).toBe(true)
    expect(csv).toContain("SUMMARY,count=1,paid_total,200,20.00,reconciled")
  })
})
