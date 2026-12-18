import { describe, expect, it } from "vitest"
import { reconcileTenantCredits, refundTaskCredits, settleTaskCredits } from "../src/jobs/settle"

describe("worker settle coordinator", () => {
  it("透传幂等结算与退款，并在账本不平时报错", async () => {
    const settled = await settleTaskCredits(
      { tenantId: "t1", userId: "u1", taskId: "task-1", points: 20 },
      { settle: async () => ({ duplicate: true, balance: 80n, frozen: 0n }) },
    )
    expect(settled).toEqual({ duplicate: true, balance: 80n, frozen: 0n })

    const refunded = await refundTaskCredits(
      { tenantId: "t1", userId: "u1", taskId: "task-2", points: 20, memo: "TIMEOUT" },
      { refund: async () => ({ duplicate: false, balance: 80n, frozen: 0n }) },
    )
    expect(refunded.balance).toBe(80n)

    await expect(
      reconcileTenantCredits("t1", {
        verify: async () => ({ consistent: true, ledgerSum: 80n, accountBalance: 80n, accountFrozen: 0n }),
      }),
    ).resolves.toMatchObject({ consistent: true })

    await expect(
      reconcileTenantCredits("t1", {
        verify: async () => ({ consistent: false, ledgerSum: 60n, accountBalance: 80n, accountFrozen: 0n }),
      }),
    ).rejects.toThrow("ledger mismatch")
  })
})
