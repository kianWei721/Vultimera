/**
 * 合同级计费验收套件（PRD §12.2 M01–M05、N10，直连真实 PostgreSQL 16 + RLS + 触发器）。
 *
 * 运行：pnpm test:credits
 * 覆盖：
 *   M01 生成失败 → balance 不变，frozen 归 0，ledger 有 refund(delta=0)
 *   M02 同任务重复回调 → 只结算一次（idem_key 生效）
 *   M03 10 并发抢 100 积分（每单 20）→ 精确成功 5 个，其余 INSUFFICIENT_POINTS
 *   M04 后台改价 → 下次提交立刻按新价计费
 *   M05 任意时刻 SUM(credit_ledger.delta) === credit_accounts.balance
 *   N10 同租户内重复提交只为归属用户复用任务，并且只冻结一次积分
 */
import "../../packages/db/scripts/load-env"
import {
  creditAccountBalance,
  failTaskWithRefund,
  getCreditBalance,
  listPublicModelRoutes,
  prisma,
  reserveAndCreateTask,
  verifyTenantLedgerConsistency,
  withTenant,
} from "../../packages/db/src/index"
import {
  buildModelCatalogFromRoutes,
  calculateGeneratePoints,
  resolveGenerateRoute,
} from "../../packages/domain/src/index"
import { reconcileTenantCredits, settleTaskCredits } from "../../apps/worker/src/jobs/settle"

let pass = 0
let fail = 0

function assert(name: string, cond: boolean, detail = "") {
  if (cond) {
    pass += 1
    console.log(`  ✓ ${name}${detail ? ` (${detail})` : ""}`)
  } else {
    fail += 1
    console.error(`  ✗ ${name}${detail ? ` (${detail})` : ""}`)
  }
}

async function main() {
  const tag = `${Date.now()}-${Math.floor(Math.random() * 1000)}`
  const tenant = await prisma.tenant.create({
    data: { slug: `t07-credits-${tag}`, name: "T07 Credits Test Tenant" },
  })
  const user = await prisma.user.create({
    data: { email: `t07-${tag}@motoidea.test`, nickname: "T07-User", permanentAccess: true },
  })
  const provId = `t07-prov-${tag}`
  const routeId = `t07-route-${tag}`
  let otherUserId: string | undefined
  let otherTenantId: string | undefined

  try {
    // 初始充值 100 分
    const init = await creditAccountBalance({
      tenantId: tenant.id,
      userId: user.id,
      kind: "recharge",
      points: 100,
      idemKey: `t07:init:${tag}`,
      memo: "initial topup",
    })
    assert("初始化充值 100 分", !init.duplicate && init.balance === 100n)

    // 重复充值幂等
    const initDup = await creditAccountBalance({
      tenantId: tenant.id,
      userId: user.id,
      kind: "recharge",
      points: 100,
      idemKey: `t07:init:${tag}`,
    })
    assert("重复充值 idemKey 幂等不加倍", initDup.duplicate && initDup.balance === 100n)

    // ---------------- M01：失败不扣积分，留 refund 流水 ----------------
    console.log("\n[M01] 生成失败 → balance 不变 + refund 留痕")
    const r1 = await reserveAndCreateTask({
      tenantId: tenant.id,
      userId: user.id,
      routeId: "beauty-main",
      modelId: "gemini-nano-banana-2",
      prompt: "M01 fail test",
      aspectRatio: "3:4",
      imageSize: "2K",
      generateCount: 1,
      refUrls: [],
      pointsReserved: 20,
    })
    if (!r1.ok) throw new Error("M01 reserve failed unexpectedly")
    const midBal = await getCreditBalance(tenant.id)
    assert("M01a 预扣只动 frozen(20)，balance(100) 不变", midBal.balance === 100n && midBal.frozen === 20n)

    await failTaskWithRefund(tenant.id, r1.task.id, { terminalStatus: "failed", errorCode: "NO_ROUTE" })
    const afterM01 = await getCreditBalance(tenant.id)
    const m01Ledger = await withTenant(tenant.id, (db) =>
      db.creditLedger.findUnique({ where: { idemKey: `refund:${r1.task.id}` } }),
    )
    assert(
      "M01b 失败退款后 balance 仍为 100、frozen=0 且存在 delta=0 的 refund 流水",
      afterM01.balance === 100n && afterM01.frozen === 0n && m01Ledger?.kind === "refund" && m01Ledger.delta === 0n,
    )
    const c1 = await reconcileTenantCredits(tenant.id)
    assert("M05@M01 SUM(ledger.delta) === balance", c1.consistent && c1.ledgerSum === 100n)

    // ---------------- M02：同任务重复回调只结算一次 ----------------
    console.log("\n[M02] 同任务重复回调 → 只结算一次（idem_key）")
    const r2 = await reserveAndCreateTask({
      tenantId: tenant.id,
      userId: user.id,
      routeId: "beauty-main",
      modelId: "gemini-nano-banana-2",
      prompt: "M02 duplicate callback test",
      aspectRatio: "3:4",
      imageSize: "2K",
      generateCount: 1,
      refUrls: [],
      pointsReserved: 20,
    })
    if (!r2.ok) throw new Error("M02 reserve failed")

    // 3 次并发/重复结算回调同一任务
    const [s1, s2, s3] = await Promise.all([
      settleTaskCredits({ tenantId: tenant.id, userId: user.id, taskId: r2.task.id, points: 20 }),
      settleTaskCredits({ tenantId: tenant.id, userId: user.id, taskId: r2.task.id, points: 20 }),
      settleTaskCredits({ tenantId: tenant.id, userId: user.id, taskId: r2.task.id, points: 20 }),
    ])
    const nonDupCount = [s1, s2, s3].filter((x) => !x.duplicate).length
    const afterM02 = await getCreditBalance(tenant.id)
    assert(
      "M02 3 次并发结算回调仅生效 1 次，余额精确扣 20 → 80",
      nonDupCount === 1 && afterM02.balance === 80n && afterM02.frozen === 0n,
      `nonDup=${nonDupCount} bal=${afterM02.balance}`,
    )
    const c2 = await reconcileTenantCredits(tenant.id)
    assert("M05@M02 SUM(ledger.delta) === balance", c2.consistent && c2.ledgerSum === 80n)

    // ---------------- M03：10 并发抢 100 积分（每单 20）→ 精确成功 5 个 ----------------
    console.log("\n[M03] 10 并发抢 100 积分（每单 20）→ 精确成功 5 个")
    // 补 20 分回到 100 分
    await creditAccountBalance({
      tenantId: tenant.id,
      userId: user.id,
      kind: "recharge",
      points: 20,
      idemKey: `t07:m03topup:${tag}`,
    })
    const beforeM03 = await getCreditBalance(tenant.id)
    assert("M03 准备就绪：余额 100、冻结 0", beforeM03.balance === 100n && beforeM03.frozen === 0n)

    const raceResults = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        reserveAndCreateTask({
          tenantId: tenant.id,
          userId: user.id,
          routeId: "beauty-main",
          modelId: "gemini-nano-banana-2",
          prompt: `M03 race #${idx + 1}`,
          aspectRatio: "3:4",
          imageSize: "2K",
          generateCount: 1,
          refUrls: [],
          pointsReserved: 20,
        }),
      ),
    )
    const succeeded = raceResults.filter((r) => r.ok)
    const rejected = raceResults.filter((r) => !r.ok && r.reason === "INSUFFICIENT_POINTS")
    const afterM03 = await getCreditBalance(tenant.id)
    assert(
      "M03 10 并发抢 100 分精确成功 5 个、拒绝 5 个，frozen=100、available=0",
      succeeded.length === 5 &&
        rejected.length === 5 &&
        afterM03.balance === 100n &&
        afterM03.frozen === 100n &&
        afterM03.available === 0n,
      `ok=${succeeded.length} rej=${rejected.length} bal=${afterM03.balance} frozen=${afterM03.frozen}`,
    )

    // 把 5 个成功抢到的任务全部结算，验证账本最终平衡到 0
    for (const r of succeeded) {
      if (r.ok) {
        await settleTaskCredits({ tenantId: tenant.id, userId: user.id, taskId: r.task.id, points: 20 })
      }
    }
    const c3 = await verifyTenantLedgerConsistency(tenant.id)
    assert(
      "M05@M03 全部结算后 balance=0、frozen=0 且 SUM(ledger.delta) === 0",
      c3.consistent && c3.accountBalance === 0n && c3.accountFrozen === 0n && c3.ledgerSum === 0n,
      `sum=${c3.ledgerSum} bal=${c3.accountBalance} frozen=${c3.accountFrozen}`,
    )

    // ---------------- M04：后台改价 → 下次提交立刻按新价 ----------------
    console.log("\n[M04] 后台改价 → 下次提交立刻按新价")
    await prisma.modelProvider.create({
      data: { id: provId, label: "T07 Test Provider", kind: "cn", baseUrl: "https://test.local", authType: "bearer" },
    })
    await prisma.modelRoute.create({
      data: {
        id: routeId,
        providerId: provId,
        modelId: "gemini-nano-banana-2",
        label: "T07 Test Route",
        capabilities: { maxRef: 6 },
        pricePoints: 16,
        costPerImage: 0.3,
        priceOverride: { "1K": 16, "2K": 16, "4K": 22 },
      },
    })

    const catBefore = buildModelCatalogFromRoutes(await listPublicModelRoutes())
    const matchBefore = resolveGenerateRoute(catBefore, "gemini-nano-banana-2", routeId)
    const priceBefore = matchBefore ? calculateGeneratePoints(matchBefore.route, "2K", 1) : -1

    await prisma.modelRoute.update({
      where: { id: routeId },
      data: { pricePoints: 25, priceOverride: { "1K": 20, "2K": 25, "4K": 40 } },
    })

    const catAfter = buildModelCatalogFromRoutes(await listPublicModelRoutes())
    const matchAfter = resolveGenerateRoute(catAfter, "gemini-nano-banana-2", routeId)
    const priceAfter2k = matchAfter ? calculateGeneratePoints(matchAfter.route, "2K", 1) : -1
    const priceAfter4k = matchAfter ? calculateGeneratePoints(matchAfter.route, "4K", 2) : -1
    assert(
      "M04 后台改价后下次计价即时生效（16 → 25，4K×2 → 80）",
      priceBefore === 16 && priceAfter2k === 25 && priceAfter4k === 80,
      `before=${priceBefore} after2K=${priceAfter2k} after4Kx2=${priceAfter4k}`,
    )

    console.log("\n[N10] 同租户生成任务的幂等归属与积分冻结")
    const otherUser = await prisma.user.create({
      data: { email: `t07-other-${tag}@motoidea.test`, permanentAccess: true },
    })
    otherUserId = otherUser.id
    await withTenant(tenant.id, (db) =>
      db.tenantMember.createMany({
        data: [
          { tenantId: tenant.id, userId: user.id },
          { tenantId: tenant.id, userId: otherUser.id },
        ],
      }),
    )
    await creditAccountBalance({
      tenantId: tenant.id,
      userId: user.id,
      kind: "recharge",
      points: 20,
      idemKey: `t07:n10topup:${tag}`,
    })
    const request = {
      tenantId: tenant.id,
      userId: user.id,
      routeId,
      modelId: "gemini-nano-banana-2",
      prompt: "N10 幂等提交验收",
      aspectRatio: "3:4",
      imageSize: "2K",
      generateCount: 1,
      refUrls: [],
      pointsReserved: 20,
      idemKey: `t07:n10task:${tag}`,
    }
    const [first, concurrent] = await Promise.all([
      reserveAndCreateTask(request),
      reserveAndCreateTask(request),
    ])
    assert(
      "N10 A 并发提交同一个键，只创建一条任务且两次返回同一任务",
      first.ok && concurrent.ok && first.task.id === concurrent.task.id && first.duplicate !== concurrent.duplicate,
    )

    const otherSubmission = await reserveAndCreateTask({ ...request, userId: otherUser.id })
    assert(
      "N10 同租户 B 使用相同键，返回 DUPLICATE_SUBMIT 且不返回任务",
      !otherSubmission.ok && otherSubmission.reason === "DUPLICATE_SUBMIT" && !("task" in otherSubmission),
    )
    const [afterIdempotency, taskCount] = await Promise.all([
      getCreditBalance(tenant.id),
      withTenant(tenant.id, (db) => db.task.count({ where: { idemKey: request.idemKey } })),
    ])
    assert(
      "N10 整个过程只冻结一次积分",
      afterIdempotency.balance === 20n && afterIdempotency.frozen === 20n && taskCount === 1,
      `balance=${afterIdempotency.balance} frozen=${afterIdempotency.frozen} tasks=${taskCount}`,
    )

    const otherTenant = await prisma.tenant.create({
      data: { slug: `t07-other-${tag}`, name: "T07 Second Credits Test Tenant" },
    })
    otherTenantId = otherTenant.id
    await creditAccountBalance({
      tenantId: otherTenant.id,
      userId: otherUser.id,
      kind: "recharge",
      points: 20,
      idemKey: `t07:n10othertopup:${tag}`,
    })
    const otherTenantSubmission = await reserveAndCreateTask({
      ...request,
      tenantId: otherTenant.id,
      userId: otherUser.id,
    })
    const otherTenantBalance = await getCreditBalance(otherTenant.id)
    assert(
      "N10 跨租户同键返回 DUPLICATE_SUBMIT，积分冻结回滚",
      !otherTenantSubmission.ok && otherTenantSubmission.reason === "DUPLICATE_SUBMIT" &&
        !("task" in otherTenantSubmission) && otherTenantBalance.balance === 20n && otherTenantBalance.frozen === 0n,
      `balance=${otherTenantBalance.balance} frozen=${otherTenantBalance.frozen}`,
    )
  } finally {
    await prisma.modelRoute.deleteMany({ where: { id: routeId } }).catch(() => {})
    await prisma.modelProvider.deleteMany({ where: { id: provId } }).catch(() => {})
    await withTenant(tenant.id, async (db) => {
      await db.asset.deleteMany({ where: { tenantId: tenant.id } })
      await db.generationCost.deleteMany({ where: { tenantId: tenant.id } })
      await db.creditLedger.deleteMany({ where: { tenantId: tenant.id } })
      await db.creditAccount.deleteMany({ where: { tenantId: tenant.id } })
      await db.task.deleteMany({ where: { tenantId: tenant.id } })
      await db.tenantMember.deleteMany({ where: { tenantId: tenant.id } })
    }).catch(() => {})
    if (otherTenantId) {
      const tenantId = otherTenantId
      await withTenant(tenantId, async (db) => {
        await db.task.deleteMany({ where: { tenantId } })
        await db.creditLedger.deleteMany({ where: { tenantId } })
        await db.creditAccount.deleteMany({ where: { tenantId } })
      }).catch(() => {})
      await prisma.tenant.delete({ where: { id: tenantId } }).catch(() => {})
    }
    if (otherUserId) await prisma.user.delete({ where: { id: otherUserId } }).catch(() => {})
    await prisma.user.delete({ where: { id: user.id } }).catch(() => {})
    await prisma.tenant.delete({ where: { id: tenant.id } }).catch(() => {})
    await prisma.$disconnect()
  }

  console.log(`\n${"─".repeat(56)}`)
  console.log(`M01–M05、N10 计费验收：通过 ${pass}　失败 ${fail}`)
  process.exit(fail === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
