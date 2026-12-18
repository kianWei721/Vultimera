/**
 * 合同级端到端验收套件（tests/README.md #30 + PRD §12.3 W01–W04 + 合规 AIGC 下载）。
 *
 * 完整覆盖真实 HTTP + PostgreSQL 16 (RLS) + Redis 7 全链路：
 *   1. GET /api/captcha → 注册发码（测试进程模拟邮件投递）→ POST /api/auth/register（签发 HttpOnly Cookie）
 *   2. GET /api/bootstrap?view=generate（16 套原创模板、4 模型、零 serverPrompt/costPerImage）
 *   3. GET /api/automation-workflows（15 条工作流 / 73 步，全响应零 serverPrompt，W03）
 *   4. 启动三步样例工作流
 *   5. W01：未完成 STEP 1 直接调 STEP 2 generate → 409 STEP_LOCKED
 *   6. POST /api/upload 上传合法 WebP 参考图（≤300KB）
 *   7. STEP 1 提交生成 → Worker（mock Provider 指向本地 WebP 静态服务）装配服务端提示词与参考图并结算积分
 *   8. STEP 1 确认结果 → 自动解锁 STEP 2
 *   9. STEP 2 与 STEP 3 手动参考图覆盖确认 → 完成整条工作流归档（complete）
 *  10. GET /api/assets/:id/download 下载产出图 → 校验 WebP ≤300KB 且含合规 AIGC XMP 元数据
 *  11. M05 账本对账：SUM(credit_ledger.delta) === credit_accounts.balance
 *
 * 运行：E2E_BASE_URL=http://127.0.0.1:3000 pnpm test:e2e
 */
import "../../packages/db/scripts/load-env"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { Queue } from "bullmq"
import {
  creditAccountBalance,
  getCreditBalance,
  prisma,
  verifyTenantLedgerConsistency,
  withTenant,
} from "../../packages/db/src/index"
import { extractAigcMetadata } from "../../packages/domain/src/index"
import { deleteTenantUploadFile } from "../../apps/web/lib/local-storage"
import { kvSetEx } from "../../apps/web/lib/redis-store"
import { sendVerificationCode } from "../../apps/web/lib/verification-code"
import { processWorkflowStepJob } from "../../apps/worker/src/jobs/workflow-step"
import type { GenRequest, GenResult } from "../../apps/worker/src/providers"

function loadRootEnv() {
  try {
    const raw = readFileSync(join(process.cwd(), ".env"), "utf8")
    for (const line of raw.split(/\r?\n/)) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line)
      if (!m) continue
      const k = m[1]!
      let v = m[2]!.trim()
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1)
      }
      if (!process.env[k]) process.env[k] = v
    }
  } catch {
    // 无根 .env 时保留进程环境变量
  }
}

loadRootEnv()

// 最小合法 1×1 无损 WebP（44 bytes，远小于 300KB）
const MINIMAL_WEBP = Buffer.from(
  "UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=",
  "base64",
)

function parseRedisConnection(rawUrl: string) {
  const u = new URL(rawUrl)
  return {
    host: u.hostname || "127.0.0.1",
    port: u.port ? Number(u.port) : 6379,
    password: u.password || undefined,
    db: u.pathname && u.pathname.length > 1 ? Number(u.pathname.slice(1)) : 0,
    maxRetriesPerRequest: null as null,
  }
}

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

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get("set-cookie") || ""
  const m = /moto_session=([^;]+)/.exec(setCookie)
  return m ? `moto_session=${m[1]}` : ""
}

// 仅在本测试进程截获模拟邮件。Web 仍按正常路径在共享 Redis 核验一次性注册凭证。
async function registrationMail(contact: string, captchaId: string, captchaCode: string) {
  const config = {
    RECOVERY_TENCENT_SECRET_ID: "e2e-only", RECOVERY_TENCENT_SECRET_KEY: "e2e-only",
    RECOVERY_EMAIL_FROM: "sender@example.invalid", REGISTER_EMAIL_TEMPLATE_ID: "9981",
  }
  const previous = Object.keys(config).map((key) => [key, process.env[key]] as const)
  const originalFetch = globalThis.fetch
  let code = ""
  try {
    Object.assign(process.env, config)
    globalThis.fetch = async (url, init) => {
      const payload = JSON.parse(String(init?.body))
      if (String(url) !== "https://ses.tencentcloudapi.com/" || payload.Destination?.[0] !== contact ||
          payload.Template?.TemplateID !== 9981) throw new Error("注册邮件模板或收件人错误")
      code = JSON.parse(payload.Template.TemplateData).code
      return Response.json({ Response: { MessageId: "e2e" } })
    }
    const nonce = await sendVerificationCode("register", { contact, captchaId, captchaCode }, "e2e")
    if (!/^\d{6}$/.test(code)) throw new Error("未收到模拟注册邮件")
    return { captchaId: "reg_" + nonce, captchaCode: code }
  } finally {
    globalThis.fetch = originalFetch
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

async function main() {
  const baseUrl = (process.env.E2E_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "")
  const tag = `${Date.now()}-${Math.floor(Math.random() * 1000)}`
  const email = `e2e-${tag}@motoidea.test`
  const workflowId = "social-showcase-case"

  // 启动本地轻量 WebP 模拟文件服务（供下载接口拉取并注入 AIGC 元数据）
  const mockImgServer = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "image/webp" })
    res.end(MINIMAL_WEBP)
  })
  await new Promise<void>((resolve) => mockImgServer.listen(0, "127.0.0.1", resolve))
  const mockPort = (mockImgServer.address() as AddressInfo).port
  const mockWebpUrl = `http://127.0.0.1:${mockPort}/step1-result.webp`

  let userId = ""
  let tenantId = ""
  let uploadedStorageKey = ""
  let step1TaskId = ""

  try {
    // 1. 图形验证码 + 真实注册
    console.log("[1] 图形验证码（零 <text>）+ 注册账号")
    const capRes = await fetch(`${baseUrl}/api/captcha`)
    const capJson = (await capRes.json()) as { captchaId?: string; svg?: string }
    const captchaId = capJson.captchaId ?? ""
    const svg = capJson.svg ?? ""
    assert(
      "GET /api/captcha 返回纯 <path> SVG 且零 <text>",
      capRes.status === 200 && Boolean(captchaId) && svg.includes("<path") && !/<text\b/i.test(svg),
    )

    // 旧版仅凭图形验证码的请求必须被拒绝，随后使用同一人机凭证申请注册邮件。
    const testCode = "E2E9"
    const codeHash = createHash("sha256").update(testCode).digest("hex")
    await kvSetEx(`moto:captcha:${captchaId}`, codeHash, 120)

    const register = (verification: { captchaId: string; captchaCode: string }) => fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contact: email,
        password: "E2ePassword#2026",
        nickname: "E2E验收员",
        ...verification,
        agreement: { accepted: true },
      }),
    })
    const oldRes = await register({ captchaId, captchaCode: testCode })
    assert("仅人机验证不可建号", oldRes.status === 400 && !extractSessionCookie(oldRes))
    if (oldRes.status !== 400) throw new Error("注册入口未拒绝旧版请求")
    const credentials = await registrationMail(email, captchaId, testCode)
    const regRes = await register(credentials)
    const regJson = (await regRes.json()) as {
      user?: { id?: string; tenantId?: string }
    }
    const cookie = extractSessionCookie(regRes)
    userId = regJson.user?.id ?? ""
    tenantId = regJson.user?.tenantId ?? ""
    assert(
      "POST /api/auth/register 成功并签发 HttpOnly 会话 Cookie",
      regRes.status === 200 && Boolean(cookie) && /HttpOnly/i.test(regRes.headers.get("set-cookie") ?? "") &&
        Boolean(userId) && Boolean(tenantId),
      `userId=${userId.slice(0, 8)}`,
    )

    if (!userId || !tenantId || !cookie) throw new Error("注册未返回有效会话，停止后续检查")
    const replay = await register(credentials)
    assert("注册验证码仅能使用一次", replay.status === 400 && !extractSessionCookie(replay))

    // 开通永久生成权限并充值 200 积分（模拟真实付费/CDKEY 开通）
    await prisma.user.update({ where: { id: userId }, data: { permanentAccess: true } })
    await creditAccountBalance({
      tenantId,
      userId,
      kind: "recharge",
      points: 200,
      idemKey: `e2e:topup:${tag}`,
      memo: "E2E topup",
    })

    // 2. Bootstrap 模板与安全脱敏检查
    console.log("\n[2] Bootstrap 模板与工作流列表安全核验（W03）")
    const bootRes = await fetch(`${baseUrl}/api/bootstrap?view=generate`, {
      headers: { Cookie: cookie },
    })
    const bootText = await bootRes.text()
    const bootJson = JSON.parse(bootText) as {
      constants?: { templates?: unknown[]; models?: unknown[] }
    }
    assert(
      "GET /api/bootstrap?view=generate 含 16 套模板 + 4 模型且零敏感字段",
      bootRes.status === 200 &&
        (bootJson.constants?.templates?.length ?? 0) === 16 &&
        (bootJson.constants?.models?.length ?? 0) >= 4 &&
        !bootText.includes("serverPrompt") &&
        !bootText.includes("costPerImage"),
    )

    const wfListRes = await fetch(`${baseUrl}/api/automation-workflows`, {
      headers: { Cookie: cookie },
    })
    const wfListText = await wfListRes.text()
    const wfListJson = JSON.parse(wfListText) as {
      workflows?: Array<{ id: string; steps: Array<{ id: string; seq: number }> }>
    }
    const allWorkflows = wfListJson.workflows ?? []
    const targetWf = allWorkflows.find((w) => w.id === workflowId)
    assert(
      "W03 GET /api/automation-workflows 返回 15 条工作流且全量零 serverPrompt",
      wfListRes.status === 200 && allWorkflows.length === 15 && !wfListText.includes("serverPrompt"),
    )
    if (!targetWf || targetWf.steps.length < 3) {
      throw new Error(`工作流 ${workflowId} 步骤不足`)
    }
    const step1 = targetWf.steps[0]!
    const step2 = targetWf.steps[1]!
    const step3 = targetWf.steps[2]!

    // 3. 发起工作流运行 + W01 越级锁定验证
    console.log("\n[3] 启动工作流运行 + W01 越级锁定 409")
    const runRes = await fetch(`${baseUrl}/api/automation-workflows/${workflowId}/runs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ title: "E2E全链路案例" }),
    })
    const runJson = (await runRes.json()) as { run?: { id?: string } }
    const runId = runJson.run?.id ?? ""
    assert("POST /runs 创建运行实例成功 (201)", runRes.status === 201 && Boolean(runId))

    const lockedRes = await fetch(
      `${baseUrl}/api/automation-workflows/${workflowId}/steps/${step2.id}/generate`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          workflowRunId: runId,
          complianceConsent: true,
        }),
      },
    )
    const lockedJson = (await lockedRes.json()) as { code?: string; error?: string }
    assert(
      "W01 未完成 STEP 1 直接调 STEP 2 返回 409 STEP_LOCKED",
      lockedRes.status === 409 && lockedJson.code === "STEP_LOCKED",
      `status=${lockedRes.status}, msg=${lockedJson.error}`,
    )

    // 4. 上传合法 WebP 参考图
    console.log("\n[4] 上传 WebP 参考图 + STEP 1 生成 → Worker 结算 → 确认解锁 STEP 2")
    const form = new FormData()
    form.append("file", new Blob([MINIMAL_WEBP], { type: "image/webp" }), "patient.webp")
    form.append("workflowId", workflowId)
    const uploadRes = await fetch(`${baseUrl}/api/upload`, {
      method: "POST",
      headers: { Cookie: cookie },
      body: form,
    })
    const uploadJson = (await uploadRes.json()) as {
      asset?: { id?: string; url?: string; storageKey?: string }
    }
    const uploadedAssetId = uploadJson.asset?.id ?? ""
    const uploadedUrl = uploadJson.asset?.url ?? ""
    uploadedStorageKey = uploadJson.asset?.storageKey ?? ""
    assert(
      "POST /api/upload 接受 WebP 参考图并落租户前缀 (201)",
      uploadRes.status === 201 && Boolean(uploadedAssetId) && uploadedStorageKey.startsWith(`tenants/${tenantId}/`),
    )

    // 5. STEP 1 提交生成
    const s1GenRes = await fetch(
      `${baseUrl}/api/automation-workflows/${workflowId}/steps/${step1.id}/generate`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          workflowRunId: runId,
          prompt: "保持自然光皮肤细节",
          referenceUrls: [`${baseUrl}${uploadedUrl}`],
          complianceConsent: true,
        }),
      },
    )
    const s1GenJson = (await s1GenRes.json()) as {
      task?: { id?: string; status?: string }
      pointsReserved?: number
    }
    step1TaskId = s1GenJson.task?.id ?? ""
    const balDuring = await getCreditBalance(tenantId)
    assert(
      "STEP 1 提交成功入队且预扣 frozen（balance 不动）",
      s1GenRes.status === 200 && Boolean(step1TaskId) && balDuring.balance === 200n && balDuring.frozen > 0n,
      `balance=${balDuring.balance}, frozen=${balDuring.frozen}`,
    )

    // 6. 执行 Worker 工作流步骤处理（注入本地 WebP mock Provider，验证 W03/W04 装配与真实结算）
    let capturedPrompt = ""
    let capturedRefs: string[] = []
    const workerOutcome = await processWorkflowStepJob(
      {
        kind: "workflow-step",
        taskId: step1TaskId,
        tenantId,
        userId,
        workflowId,
        stepId: step1.id,
        workflowRunId: runId,
        userPrompt: "保持自然光皮肤细节",
        userRefUrls: [`${baseUrl}${uploadedUrl}`],
      },
      {
        router: {
          run: async (req: GenRequest): Promise<GenResult> => {
            capturedPrompt = req.prompt
            capturedRefs = [...(req.refImages ?? [])]
            return {
              provider: "ark",
              model: req.modelId ?? "doubao-seedream-4-0",
              urls: [mockWebpUrl],
              costCny: 0.2,
              latencyMs: 120,
              providerTaskId: `e2e-prov-${tag}`,
              raw: { mock: true },
            }
          },
        },
      },
    )
    const step1AssetId = workerOutcome.assetIds[0] ?? ""
    const balAfter = await getCreditBalance(tenantId)
    assert(
      "Worker 完成 STEP 1：三段提示词含用户补充、参考图完整、积分正式结算且产出资产",
      Boolean(step1AssetId) &&
        capturedPrompt.endsWith("保持自然光皮肤细节") &&
        capturedRefs.includes(`${baseUrl}${uploadedUrl}`) &&
        balAfter.frozen === 0n &&
        balAfter.balance < 200n,
      `assetId=${step1AssetId.slice(0, 8)}, balance=${balAfter.balance}`,
    )

    // 7. 确认 STEP 1 → 解锁 STEP 2
    const confirmRes = await fetch(
      `${baseUrl}/api/automation-workflows/${workflowId}/steps/${step1.id}/confirm`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          workflowRunId: runId,
          assetId: step1AssetId,
        }),
      },
    )
    const confirmJson = (await confirmRes.json()) as {
      run?: { stepStates?: Array<{ stepId: string; status: string }> }
    }
    const step2AfterS1 = confirmJson.run?.stepStates?.find((s) => s.stepId === step2.id)
    assert(
      "POST /steps/step1/confirm 确认成功并解锁 STEP 2 (ready)",
      confirmRes.status === 200 && step2AfterS1?.status === "ready",
      `step2.status=${step2AfterS1?.status}`,
    )

    // 8. STEP 2 与 STEP 3 逐级覆盖确认 → 归档完成整条工作流
    console.log("\n[5] STEP 2/3 逐级覆盖确认 → 完成工作流 → 下载资产校验 AIGC 元数据与体积")
    const s2ManualRes = await fetch(
      `${baseUrl}/api/automation-workflows/${workflowId}/steps/${step2.id}/manual-reference`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          workflowRunId: runId,
          assetId: uploadedAssetId,
        }),
      },
    )
    assert("STEP 2 manual-reference 覆盖确认并解锁 STEP 3 (200)", s2ManualRes.status === 200)

    const s3ManualRes = await fetch(
      `${baseUrl}/api/automation-workflows/${workflowId}/steps/${step3.id}/manual-reference`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          workflowRunId: runId,
          assetId: uploadedAssetId,
        }),
      },
    )
    assert("STEP 3 manual-reference 覆盖确认成功 (200)", s3ManualRes.status === 200)

    const completeRes = await fetch(
      `${baseUrl}/api/automation-workflows/${workflowId}/runs/${runId}/complete`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ title: "E2E验收归档文件夹" }),
      },
    )
    const completeJson = (await completeRes.json()) as {
      run?: { status?: string }
    }
    assert(
      "POST /runs/:runId/complete 整条工作流归档为 completed",
      completeRes.status === 200 && completeJson.run?.status === "completed",
    )

    // 9. 下载 AI 产出资产 → 校验 WebP ≤300KB + AIGC XMP 隐式标识
    const dlRes = await fetch(`${baseUrl}/api/assets/${step1AssetId}/download`, {
      headers: { Cookie: cookie },
    })
    const dlBytes = new Uint8Array(await dlRes.arrayBuffer())
    const aigcHeader = dlRes.headers.get("x-aigc-generated")
    const extracted = extractAigcMetadata(dlBytes)
    assert(
      "GET /api/assets/:id/download 返回 200、≤300KB WebP 且含合规 AIGC 元数据",
      dlRes.status === 200 &&
        aigcHeader === "true" &&
        dlBytes.byteLength > 0 &&
        dlBytes.byteLength <= 300 * 1024 &&
        extracted?.AIGC === "AI-Generated" &&
        extracted?.Label === "1" &&
        extracted?.ProduceID === step1AssetId,
      `bytes=${dlBytes.byteLength}B, AIGC=${extracted?.AIGC}, Label=${extracted?.Label}`,
    )

    // 10. M05 账本恒等核验
    const recon = await verifyTenantLedgerConsistency(tenantId)
    assert(
      "M05 账本一致性：SUM(credit_ledger.delta) === credit_accounts.balance",
      recon.consistent && recon.ledgerSum === recon.accountBalance,
      `ledgerSum=${recon.ledgerSum}, balance=${recon.accountBalance}`,
    )

    console.log(`\n${"─".repeat(56)}`)
    console.log(`E2E 全链路验收结果：通过 ${pass}  失败 ${fail}`)
    if (fail > 0) process.exitCode = 1
  } finally {
    mockImgServer.close()
    if (step1TaskId) {
      const queue = new Queue("moto-generate", {
        connection: parseRedisConnection(process.env.REDIS_URL || "redis://localhost:6379"),
      })
      try {
        const job = await queue.getJob(`wf-${step1TaskId}`)
        if (job) await job.remove().catch(() => {})
      } finally {
        await queue.close()
      }
    }
    if (tenantId && uploadedStorageKey) {
      await deleteTenantUploadFile(tenantId, uploadedStorageKey).catch(() => {})
    }
    if (tenantId) {
      await withTenant(tenantId, async (db) => {
        await db.asset.deleteMany({ where: { tenantId } })
        await db.generationCost.deleteMany({ where: { tenantId } })
        await db.task.deleteMany({ where: { tenantId } })
        await db.workflowRun.deleteMany({ where: { tenantId } })
        await db.creditLedger.deleteMany({ where: { tenantId } })
        await db.creditAccount.deleteMany({ where: { tenantId } })
        await db.tenantMember.deleteMany({ where: { tenantId } })
      })
      await prisma.tenant.delete({ where: { id: tenantId } }).catch(() => {})
    }
    if (userId) {
      await prisma.session.deleteMany({ where: { userId } })
      await prisma.user.delete({ where: { id: userId } }).catch(() => {})
    }
    await prisma.$disconnect()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
