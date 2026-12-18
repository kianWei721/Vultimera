/**
 * T00 骨架验证：不依赖任何 npm 包，只用 Node 22 的 TS 类型擦除跑真实业务逻辑。
 * 用法：node --experimental-strip-types verify-domain.mjs
 */
import { composePrompt, buildServerPayload } from "./packages/domain/src/prompt-compose.ts"
import { resolveStepStates, assertStepReady, isWorkflowComplete, currentStep } from "./packages/domain/src/workflow-engine.ts"
import { reserve, settle, refund, checkLedger } from "./packages/domain/src/credits.ts"
import { computeWH, MAX_PINNED_WORKFLOWS, RECHARGE_PLANS, TASK_STATUS } from "./packages/shared/src/constants.ts"
import { AppError, ERROR_STATUS, ERROR_MESSAGE } from "./packages/shared/src/errors.ts"

let pass = 0, fail = 0
const results = []

function check(name, fn) {
  try {
    fn()
    pass++
    results.push(`  ✓ ${name}`)
  } catch (e) {
    fail++
    results.push(`  ✗ ${name}\n      ${e.message}`)
  }
}
const ser = (v) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x))
function eq(a, b, msg = "") {
  const A = ser(a), B = ser(b)
  if (A !== B) throw new Error(`${msg} 期望 ${B}，实际 ${A}`)
}
function throws(fn, expectMsg) {
  try { fn() } catch (e) {
    if (expectMsg && !String(e.message).includes(expectMsg)) {
      throw new Error(`抛出信息不符：${e.message}`)
    }
    return
  }
  throw new Error("期望抛错但没抛")
}

// ---------------- 1. 提示词三段拼接 ----------------
const step = {
  recovered: {
    instruction: "将图二的耳前创口替换到图一人物脸上",
    sceneCandidates: ["在手术室内", "在面诊办公室", "在车内"],
    poseCandidates: ["人物靠坐在沙发上"],
    composed: true,
  },
}

console.log("\n[1] prompt-compose：三段顺序")

check("顺序必须是 主指令 → 场景 → 姿态", () => {
  const out = composePrompt({ step, seed: "task-1" })
  const [a, b, c] = out.split("\n\n")
  eq(a, "将图二的耳前创口替换到图一人物脸上", "主指令位")
  if (!b.startsWith("在")) throw new Error(`场景位不对：${b}`)
  eq(c, "人物靠坐在沙发上", "姿态位")
})

check("同 seed 结果可复现（幂等）", () => {
  eq(composePrompt({ step, seed: "x" }), composePrompt({ step, seed: "x" }))
})

check("不同 seed 会换场景", () => {
  const set = new Set()
  for (const s of ["a", "b", "c", "d", "e", "f"]) set.add(composePrompt({ step, seed: s }))
  if (set.size < 2) throw new Error("不同 seed 结果完全相同，抽样失效")
})

check("用户补充提示词拼在最末", () => {
  const out = composePrompt({ step, seed: "s", userPrompt: "加强毛孔细节" })
  if (!out.endsWith("加强毛孔细节")) throw new Error(out)
})

check("scene-only 步骤（无主指令）只拼场景", () => {
  const s = { recovered: { instruction: null, sceneCandidates: ["在客厅"], poseCandidates: [], composed: true } }
  eq(composePrompt({ step: s, seed: "1" }), "在客厅")
})

check("systemPrompt 拼在最前，且拼接顺序不变", () => {
  const body = buildServerPayload("【系统】保持人物一致性", composePrompt({ step, seed: "z" }))
  if (!body.startsWith("【系统】保持人物一致性\n\n")) throw new Error(body.slice(0, 40))
  if (!body.includes("将图二的耳前创口")) throw new Error("主指令丢失")
})

// ---------------- 2. 工作流 DAG ----------------
console.log("\n[2] workflow-engine：DAG 锁定")

const steps = [
  { stepId: "s1", dependsOn: [] },
  { stepId: "s2", dependsOn: ["s1"] },
  { stepId: "s3", dependsOn: ["s2"] },
]

check("初始状态：s1 ready，s2/s3 locked", () => {
  const st = resolveStepStates(steps, {})
  eq(st.map((x) => x.status), ["ready", "locked", "locked"])
})

check("s1 confirmed 后 s2 解锁", () => {
  const st = resolveStepStates(steps, { s1: { stepId: "s1", status: "confirmed", chosenAssetUrl: "u1" } })
  eq(st.map((x) => x.status), ["confirmed", "ready", "locked"])
})

check("未解锁步骤调用必须抛 STEP_LOCKED（→409）", () => {
  const st = resolveStepStates(steps, {})
  throws(() => assertStepReady(st, "s3"), "STEP_LOCKED")
})

check("同一步骤 running 时重复提交必须抛 DUPLICATE_SUBMIT（→409）", () => {
  const st = resolveStepStates(steps, { s1: { stepId: "s1", status: "running", chosenAssetUrl: null } })
  throws(() => assertStepReady(st, "s1"), "DUPLICATE_SUBMIT")
})

check("全部 confirmed 才算完成", () => {
  const done = {
    s1: { stepId: "s1", status: "confirmed", chosenAssetUrl: "a" },
    s2: { stepId: "s2", status: "confirmed", chosenAssetUrl: "b" },
    s3: { stepId: "s3", status: "confirmed", chosenAssetUrl: "c" },
  }
  if (!isWorkflowComplete(resolveStepStates(steps, done))) throw new Error("应判定完成")
  eq(currentStep(resolveStepStates(steps, done)), null)
})

// ---------------- 3. 积分三段式 ----------------
console.log("\n[3] credits：预扣 → 结算 / 退款")

check("余额不足时预扣必须拒绝", () => {
  throws(() => reserve({ balance: 100n, frozen: 0n }, 200), "INSUFFICIENT_POINTS")
})

check("预扣只动 frozen，不动 balance", () => {
  const acc = reserve({ balance: 1000n, frozen: 0n }, 160)
  eq([acc.balance, acc.frozen], [1000n, 160n])
})

check("成功结算：balance 与 frozen 同时减", () => {
  const acc = reserve({ balance: 1000n, frozen: 0n }, 160)
  const { account, ledger } = settle(acc, 160)
  eq([account.balance, account.frozen], [840n, 0n])
  eq([ledger.kind, ledger.delta, ledger.balanceAfter], ["consume", -160n, 840n])
})

check("失败退款：balance 不变，留 refund 痕迹", () => {
  const acc = reserve({ balance: 1000n, frozen: 0n }, 160)
  const { account, ledger } = refund(acc, 160, "task-9")
  eq([account.balance, account.frozen], [1000n, 0n])
  eq([ledger.kind, ledger.delta], ["refund", 0n])
  eq(ledger.idemKey, "refund:task-9")
})

check("账本自检：SUM(delta) === balance", () => {
  const rows = [
    { kind: "recharge", delta: 1100n, balanceAfter: 1100n },
    { kind: "consume", delta: -160n, balanceAfter: 940n },
    { kind: "consume", delta: -20n, balanceAfter: 920n },
    { kind: "refund", delta: 0n, balanceAfter: 920n },
  ]
  if (!checkLedger(920n, rows)) throw new Error("账本不平")
  if (checkLedger(999n, rows)) throw new Error("不平却判平")
})

// ---------------- 4. 尺寸换算 ----------------
console.log("\n[4] constants：尺寸换算（与 Python 适配层一致）")

check("3:4 2K → 1536×2048", () => eq(computeWH("3:4", "2K"), { w: 1536, h: 2048 }))
check("16:9 4K → 3840×2112", () => eq(computeWH("16:9", "4K"), { w: 3840, h: 2112 }))
check("9:16 2K → 1536×2688", () => eq(computeWH("9:16", "2K"), { w: 1536, h: 2688 }))
check("1:1 1K → 1024×1024", () => eq(computeWH("1:1", "1K"), { w: 1024, h: 1024 }))

// ---------------- 5. 常量与错误码 ----------------
console.log("\n[5] constants / errors")

check("充值套餐 3 档（100/200/500 → 1100/2400/6000）", () => {
  eq(RECHARGE_PLANS.map((p) => p.amountCny), [100, 200, 500])
  eq(RECHARGE_PLANS.map((p) => p.points), [1100, 2400, 6000])
})
check("置顶上限 = 6（文案与后端一致）", () => eq(MAX_PINNED_WORKFLOWS, 6))
check("任务状态 7 个", () => eq(TASK_STATUS.length, 7))

check("错误码语义：无权限 403，不存在 404，余额不足 402，步骤未解锁 409", () => {
  eq(ERROR_STATUS.FORBIDDEN, 403)
  eq(ERROR_STATUS.NOT_FOUND, 404)
  eq(ERROR_STATUS.INSUFFICIENT_POINTS, 402)
  eq(ERROR_STATUS.STEP_LOCKED, 409)
  eq(ERROR_STATUS.PIN_LIMIT_EXCEEDED, 422)
  eq(ERROR_STATUS.RATE_LIMITED, 429)
})

check("AppError 带 status 且可 JSON 化", () => {
  const e = new AppError("STEP_LOCKED")
  eq(e.status, 409)
  eq(JSON.parse(JSON.stringify(e)), { error: ERROR_MESSAGE.STEP_LOCKED, code: "STEP_LOCKED" })
})

// ---------------- 汇总 ----------------
console.log(results.join("\n"))
console.log(`\n${"─".repeat(56)}`)
console.log(`通过 ${pass}　失败 ${fail}`)
process.exit(fail === 0 ? 0 : 1)
