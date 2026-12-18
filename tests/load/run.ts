/**
 * 本地并发压测执行器（T30，对标 tests/load/submit.js，零额外工具即可对真实 Next.js + PG16 + Redis7 实测）。
 *
 * 运行：
 *   LOAD_BASE_URL=http://127.0.0.1:3000 pnpm test:load
 *
 * 测量指标：
 *   1) POST /api/generate（异步任务提交：鉴权 + 合规前置 + RLS 积分预扣 + BullMQ 入队）P50 / P95 / P99（硬门禁：P95 < 500ms）
 *   2) GET  /api/bootstrap?view=minimal（未登录响应体量 < 8KB + P95 < 300ms）
 *   3) GET  /api/health（P95 < 200ms）
 *   4) SSR 首屏 TTFB（/login、/generate、/factory、/mobile）
 * 测试结束后自动清理临时租户、用户、积分流水、任务记录与队列作业。
 */
import "../../packages/db/scripts/load-env"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Queue } from "bullmq"
import {
  creditAccountBalance,
  ensurePersonalWorkspace,
  hashPassword,
  openExclusiveSession,
  prisma,
  withTenant,
} from "../../packages/db/src/index"
import { issueToken } from "../../apps/web/lib/session-token"
import { SESSION_COOKIE } from "../../apps/web/lib/session-cookie"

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
    // 忽略无根 .env
  }
}

loadRootEnv()

interface BenchStats {
  total: number
  ok: number
  failed: number
  p50: number
  p90: number
  p95: number
  p99: number
  max: number
  avg: number
  rps: number
  durationMs: number
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx] ?? 0
}

async function runConcurrent(
  concurrency: number,
  totalRequests: number,
  worker: (index: number) => Promise<boolean>,
): Promise<BenchStats> {
  const latencies: number[] = []
  let nextIdx = 0
  let okCount = 0
  let failCount = 0
  const startedAt = performance.now()

  const runners = Array.from({ length: concurrency }, async () => {
    while (true) {
      const idx = nextIdx++
      if (idx >= totalRequests) break
      const t0 = performance.now()
      try {
        const success = await worker(idx)
        const dt = performance.now() - t0
        latencies.push(dt)
        if (success) okCount += 1
        else failCount += 1
      } catch {
        latencies.push(performance.now() - t0)
        failCount += 1
      }
    }
  })

  await Promise.all(runners)
  const durationMs = performance.now() - startedAt
  latencies.sort((a, b) => a - b)
  const sum = latencies.reduce((a, b) => a + b, 0)

  return {
    total: totalRequests,
    ok: okCount,
    failed: failCount,
    p50: Number(percentile(latencies, 50).toFixed(1)),
    p90: Number(percentile(latencies, 90).toFixed(1)),
    p95: Number(percentile(latencies, 95).toFixed(1)),
    p99: Number(percentile(latencies, 99).toFixed(1)),
    max: Number((latencies[latencies.length - 1] ?? 0).toFixed(1)),
    avg: Number((sum / Math.max(1, latencies.length)).toFixed(1)),
    rps: Number(((totalRequests / Math.max(1, durationMs)) * 1000).toFixed(1)),
    durationMs: Number(durationMs.toFixed(1)),
  }
}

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

async function main() {
  const baseUrl = (process.env.LOAD_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "")
  const concurrency = Math.max(1, Number(process.env.LOAD_CONCURRENCY || 10))
  const totalSubmits = Math.max(10, Number(process.env.LOAD_SUBMITS || 50))
  const secret = process.env.SESSION_SECRET || "dev-only-insecure-secret-change-me"
  const tag = `${Date.now()}-${Math.floor(Math.random() * 1000)}`

  const pwHash = await hashPassword("LoadTest#2026")
  const user = await prisma.user.create({
    data: {
      email: `load-${tag}@motoidea.test`,
      passwordHash: pwHash,
      nickname: "LoadBench",
      role: "user",
      status: "active",
      permanentAccess: true,
    },
  })
  const workspace = await ensurePersonalWorkspace(user.id, "LoadBench")
  const tenantId = workspace.tenantId

  await creditAccountBalance({
    tenantId,
    userId: user.id,
    kind: "recharge",
    points: 20_000,
    idemKey: `load:init:${tag}`,
    memo: "T30 load test credits",
  })

  const now = new Date()
  const expiresAt = new Date(now.getTime() + 3600_000)
  const tok = issueToken(secret)
  await openExclusiveSession({
    userId: user.id,
    tokenHash: tok.tokenHash,
    clientKind: "desktop",
    expiresAt,
    now,
  })
  const cookieHeader = `${SESSION_COOKIE}=${tok.cookieValue}`
  const createdTaskIds: string[] = []

  try {
    // 预热路由与连接池
    await fetch(`${baseUrl}/api/health`)
    await fetch(`${baseUrl}/api/bootstrap?view=minimal`, { headers: { Cookie: cookieHeader } })

    console.log(`[1] 并发压测 POST /api/generate（并发 ${concurrency}，共 ${totalSubmits} 次真实异步提交）`)
    const submitStats = await runConcurrent(concurrency, totalSubmits, async (i) => {
      const res = await fetch(`${baseUrl}/api/generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookieHeader,
        },
        body: JSON.stringify({
          prompt: `T30 并发压测自然棚拍医美人像 #${i}`,
          referenceUrls: [],
          model: "gemini-nano-banana-2",
          modelRouteId: "beauty-main",
          aspectRatio: "3:4",
          imageSize: "2K",
          generateCount: 1,
          complianceConsent: true,
        }),
      })
      if (res.status !== 200) return false
      const json = (await res.json()) as { task?: { id?: string } }
      if (json.task?.id) {
        createdTaskIds.push(json.task.id)
        return true
      }
      return false
    })
    console.log(
      `    结果：ok=${submitStats.ok}/${submitStats.total} | P50=${submitStats.p50}ms | P90=${submitStats.p90}ms | P95=${submitStats.p95}ms | P99=${submitStats.p99}ms | Max=${submitStats.max}ms | RPS=${submitStats.rps}`,
    )
    assert("POST /api/generate 全部提交成功", submitStats.ok === totalSubmits, `${submitStats.ok}/${totalSubmits}`)
    assert("POST /api/generate 提交延迟 P95 < 500ms（PRD §9）", submitStats.p95 < 500, `P95=${submitStats.p95}ms`)

    console.log(`\n[2] 并发压测 GET /api/bootstrap?view=minimal（未登录，并发 ${concurrency}，共 50 次）`)
    let anonBytes = 0
    let leakDetected = false
    const bootStats = await runConcurrent(concurrency, 50, async () => {
      const res = await fetch(`${baseUrl}/api/bootstrap?view=minimal`)
      if (res.status !== 200) return false
      const text = await res.text()
      anonBytes = Buffer.byteLength(text, "utf8")
      if (text.includes("serverPrompt") || text.includes("costPerImage")) leakDetected = true
      return true
    })
    console.log(
      `    结果：ok=${bootStats.ok}/50 | P50=${bootStats.p50}ms | P95=${bootStats.p95}ms | RPS=${bootStats.rps} | body=${anonBytes}B`,
    )
    assert("GET /api/bootstrap 未登录 P95 < 300ms", bootStats.ok === 50 && bootStats.p95 < 300, `P95=${bootStats.p95}ms`)
    assert("GET /api/bootstrap 未登录体量 < 8KB 且零敏感字段", anonBytes > 0 && anonBytes < 8000 && !leakDetected, `${anonBytes}B`)

    console.log(`\n[3] 并发压测 GET /api/health（并发 ${concurrency}，共 50 次）`)
    const healthStats = await runConcurrent(concurrency, 50, async () => {
      const res = await fetch(`${baseUrl}/api/health`)
      return res.status === 200
    })
    console.log(`    结果：ok=${healthStats.ok}/50 | P50=${healthStats.p50}ms | P95=${healthStats.p95}ms | RPS=${healthStats.rps}`)
    assert("GET /api/health P95 < 200ms", healthStats.ok === 50 && healthStats.p95 < 200, `P95=${healthStats.p95}ms`)

    console.log("\n[4] SSR 首屏 TTFB 实测（/login、/generate、/factory、/mobile）")
    for (const path of ["/login", "/generate", "/factory", "/mobile"]) {
      const samples: number[] = []
      let status = 0
      let htmlBytes = 0
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now()
        const res = await fetch(`${baseUrl}${path}`, {
          headers: path === "/login" ? {} : { Cookie: cookieHeader },
        })
        const html = await res.text()
        samples.push(performance.now() - t0)
        status = res.status
        htmlBytes = Buffer.byteLength(html, "utf8")
      }
      samples.sort((a, b) => a - b)
      const p95 = Number(percentile(samples, 95).toFixed(1))
      assert(
        `SSR ${path} HTTP 200 且 TTFB P95 < 500ms`,
        status === 200 && p95 < 500,
        `status=${status}, P95=${p95}ms, HTML=${(htmlBytes / 1024).toFixed(1)}KB`,
      )
    }

    console.log(`\n${"─".repeat(56)}`)
    console.log(`压测验收结果：通过 ${pass}  失败 ${fail}`)
    if (fail > 0) process.exitCode = 1
  } finally {
    // 清理测试入队的 BullMQ 作业，防止遗留在 Redis 中
    const queue = new Queue("moto-generate", {
      connection: parseRedisConnection(process.env.REDIS_URL || "redis://localhost:6379"),
    })
    try {
      for (const taskId of createdTaskIds) {
        const job = await queue.getJob(`gen-${taskId}`)
        if (job) await job.remove().catch(() => {})
      }
    } finally {
      await queue.close()
    }

    await withTenant(tenantId, async (db) => {
      await db.task.deleteMany({ where: { tenantId } })
      await db.creditLedger.deleteMany({ where: { tenantId } })
      await db.creditAccount.deleteMany({ where: { tenantId } })
      await db.tenantMember.deleteMany({ where: { tenantId } })
    })
    await prisma.session.deleteMany({ where: { userId: user.id } })
    await prisma.tenant.delete({ where: { id: tenantId } }).catch(() => {})
    await prisma.user.delete({ where: { id: user.id } }).catch(() => {})
    await prisma.$disconnect()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
