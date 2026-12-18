/**
 * Worker 积分结算、退款与账本对账协调器（T07）。
 *
 * 所有扣款/退款都带幂等键（consume:{taskId} / refund:{taskId}），
 * 重复回调只生效一次；对账入口直接校验 SUM(credit_ledger.delta) === credit_accounts.balance。
 */
import {
  refundReservedCredits,
  settleReservedCredits,
  verifyTenantLedgerConsistency,
} from "@moto/db"

export interface SettleJobDeps {
  settle: typeof settleReservedCredits
  refund: typeof refundReservedCredits
  verify: typeof verifyTenantLedgerConsistency
}

const defaultDeps: SettleJobDeps = {
  settle: settleReservedCredits,
  refund: refundReservedCredits,
  verify: verifyTenantLedgerConsistency,
}

export async function settleTaskCredits(
  input: { tenantId: string; userId?: string | null; taskId: string; points: number },
  deps: Pick<SettleJobDeps, "settle"> = defaultDeps,
) {
  return deps.settle(input)
}

export async function refundTaskCredits(
  input: { tenantId: string; userId?: string | null; taskId: string; points: number; memo?: string },
  deps: Pick<SettleJobDeps, "refund"> = defaultDeps,
) {
  return deps.refund(input)
}

export async function reconcileTenantCredits(
  tenantId: string,
  deps: Pick<SettleJobDeps, "verify"> = defaultDeps,
) {
  const report = await deps.verify(tenantId)
  if (!report.consistent) {
    throw new Error(
      `ledger mismatch for tenant ${tenantId}: sum=${report.ledgerSum} balance=${report.accountBalance}`,
    )
  }
  return report
}
