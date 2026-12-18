import { expect, it, vi } from "vitest"
import { applyRechargeStatus } from "../../../packages/db/src/recharge-store"
import { wechatOrder } from "./wechat-pay.test-fixtures"

const transaction = vi.hoisted(() => ({
  updateMany: vi.fn(),
  findFirst: vi.fn(),
  credit: vi.fn(),
}))
vi.mock("../../../packages/db/src/client", () => ({
  withTenant: (_tenantId: string, callback: (db: object) => unknown) => callback({
    rechargeOrder: { updateMany: transaction.updateMany, findFirst: transaction.findFirst },
  }),
}))
vi.mock("../../../packages/db/src/credit-store", () => ({
  creditAccountBalanceInTx: transaction.credit,
}))

it("重投同一微信单号时，只有拿到待支付订单的事务写入积分流水", async () => {
  const settlement = { ...wechatOrder, provider: "wechat" as const, status: "paid" as const }
  const stored = { ...settlement, points: 1100, userId: "69fc1194-2f7b-4a1e-99fb-fdea7c84139b" }
  transaction.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })
  transaction.findFirst.mockResolvedValue(stored)

  await expect(applyRechargeStatus(settlement)).resolves.toEqual(stored)
  await expect(applyRechargeStatus(settlement)).resolves.toEqual(stored)

  expect(transaction.updateMany).toHaveBeenCalledTimes(2)
  expect(transaction.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
    where: { ...wechatOrder, provider: "wechat", status: "pending" },
  }))
  expect(transaction.credit).toHaveBeenCalledTimes(1)
  expect(transaction.credit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    tenantId: wechatOrder.tenantId,
    points: 1100,
    idemKey: "recharge:" + wechatOrder.id,
  }))
})
