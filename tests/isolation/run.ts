/**
 * 合同级多租户隔离验收套件（PRD §12.1 T01–T06，直连真实 PostgreSQL 16 + app_rw 强制 RLS）。
 *
 * 运行：
 *   pnpm test:isolation                                      # DB RLS + 领域/存储/缓存全验
 *   ISOLATION_BASE_URL=http://127.0.0.1:3000 pnpm test:isolation  # 额外端到端穿透真实 Next.js API
 *
 * 覆盖（PRD §12.1）：
 *   T01 A 租户读 B 租户 asset        → 404（DB 层 null + HTTP 404）
 *   T02 A 租户改 B 租户 member role  → 403（DB 层拒绝 + HTTP 403 TENANT_FORBIDDEN）
 *   T03 A 租户删 B 租户 workflow     → 404（DB 层 false + HTTP 404）
 *   T04 不设 app.tenant_id 直接查    → 0 行（app_rw 角色下全租户表均为 0 行 + 跨租户写报错）
 *   T05 预签名 URL 换 tenant 前缀    → 403（验签 + HTTP /api/storage/object 403 TENANT_FORBIDDEN）
 *   T06 缓存穿透：同逻辑 key 跨租户  → 命中为 null（t:{tid}:{ns}:{key} 前缀隔离）
 */
import "../../packages/db/scripts/load-env"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { randomUUID } from "node:crypto"
import {
  createTenantWorkflow,
  deleteTenantWorkflow,
  ensurePersonalWorkspace,
  getUserAssetDetail,
  hashPassword,
  openExclusiveSession,
  prisma,
  updateTenantMemberRole,
  withAppRoleNoTenant,
  withTenant,
} from "../../packages/db/src/index"
import { issueToken } from "../../apps/web/lib/session-token"
import { SESSION_COOKIE } from "../../apps/web/lib/session-cookie"
import { deleteTenantUploadFile, saveTenantUploadFile } from "../../apps/web/lib/local-storage"
import {
  signTenantStorageUrl,
  tenantCacheDel,
  tenantCacheGet,
  tenantCacheKey,
  tenantCacheSetEx,
  verifyTenantStorageUrl,
} from "../../apps/web/lib/tenant"
import { AppError } from "../../packages/shared/src/index"

// 补充读取根目录 .env 中的 SESSION_SECRET / REDIS_URL（packages/db/scripts/load-env 只加载 packages/db/.env）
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
    // 无根 .env 时保留现有环境变量
  }
}

loadRootEnv()

const cases = {
  storageA: "租户 A 的对象存储 key 使用正确的租户前缀",
  storageB: "租户 B 的对象存储 key 使用正确的租户前缀",
  prepareWorkflow: "准备租户 B 自定义工作流成功",
  readAsset: "T01 DB：跨租户资产读取返回 null，归属租户可读",
  editMember: "T02 DB：跨租户修改成员角色被拒绝",
  deleteWorkflow: "T03 DB：跨租户删除工作流被拒绝",
  emptyTenant: "T04a app_rw 未设租户时，9 张租户表都返回 0 行",
  unsetTenant: "T04b 全新事务未设租户变量时，assets 返回 0 行",
  crossInsert: "T04c RLS 拒绝写入其他租户的记录",
  storageSignature: "T05a 预签名地址不允许跨租户使用",
  cache: "T06 Redis/KV 缓存按租户隔离",
  httpAsset: "T01 HTTP：跨租户读取、下载和上传查询均 404，归属租户返回 200",
  httpMember: "T02 HTTP：跨租户修改成员角色返回 403 TENANT_FORBIDDEN",
  httpWorkflow: "T03 HTTP：跨租户删除工作流返回 404，归属租户返回 200",
  httpStorage: "T05 HTTP：原预签名地址 200，跨租户请求返回 403",
} as const
type Case = keyof typeof cases
type Outcome = "PASS" | "FAIL" | "SKIP"
const outcomes = new Map<Case, Outcome>()
const httpCases = ["httpAsset", "httpMember", "httpWorkflow", "httpStorage"] as const
const baseUrl = process.env.ISOLATION_BASE_URL?.trim().replace(/\/$/, "") || ""

function record(key: Case, outcome: Outcome, detail = "") {
  if (outcomes.has(key)) throw new Error(`隔离验收重复记录：${key}`)
  outcomes.set(key, outcome)
  const line = `  [${outcome}] ${cases[key]}${detail ? ` (${detail})` : ""}`
  if (outcome === "FAIL") console.error(line)
  else console.log(line)
}

const assert = (key: Case, condition: boolean, detail = "") => record(key, condition ? "PASS" : "FAIL", detail)

function request(url: string, init: RequestInit) {
  return fetch(url, { ...init, signal: AbortSignal.timeout(30_000) })
}

const ONE_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=",
  "base64",
)

async function main() {
  const tag = `${Date.now()}-${Math.floor(Math.random() * 1000)}`
  const secret = process.env.SESSION_SECRET || "dev-only-insecure-secret-change-me"
  const pwHash = await hashPassword("IsoTest#2026")

  const userA = await prisma.user.create({
    data: {
      email: `iso-a-${tag}@motoidea.test`,
      passwordHash: pwHash,
      nickname: "TenantA-Owner",
      role: "user",
      status: "active",
      permanentAccess: true,
    },
  })
  const userB = await prisma.user.create({
    data: {
      email: `iso-b-${tag}@motoidea.test`,
      passwordHash: pwHash,
      nickname: "TenantB-Owner",
      role: "user",
      status: "active",
      permanentAccess: true,
    },
  })

  const wsA = await ensurePersonalWorkspace(userA.id, userA.nickname)
  const wsB = await ensurePersonalWorkspace(userB.id, userB.nickname)
  const tidA = wsA.tenantId
  const tidB = wsB.tenantId

  const assetAId = randomUUID()
  const assetBId = randomUUID()
  const wfBId = `iso-wf-b-${tag}`
  let storageKeyA = ""
  let storageKeyB = ""

  try {
    // 准备双租户本地资产与数据库记录
    const savedA = await saveTenantUploadFile({ tenantId: tidA, assetId: assetAId, ext: "png", buffer: ONE_PIXEL_PNG })
    const savedB = await saveTenantUploadFile({ tenantId: tidB, assetId: assetBId, ext: "png", buffer: ONE_PIXEL_PNG })
    storageKeyA = savedA.storageKey
    storageKeyB = savedB.storageKey

    assert("storageA", storageKeyA === `tenants/${tidA}/assets/${assetAId}.png`, storageKeyA)
    assert("storageB", storageKeyB === `tenants/${tidB}/assets/${assetBId}.png`, storageKeyB)

    await withTenant(tidA, (db) =>
      db.asset.create({
        data: {
          id: assetAId,
          tenantId: tidA,
          userId: userA.id,
          folder: "/uploads",
          storageKey: storageKeyA,
          bytes: BigInt(savedA.bytes),
          sha256: savedA.sha256,
          meta: { mimeType: "image/png", url: `/api/uploads/${assetAId}` },
        },
      }),
    )
    await withTenant(tidB, (db) =>
      db.asset.create({
        data: {
          id: assetBId,
          tenantId: tidB,
          userId: userB.id,
          folder: "/uploads",
          storageKey: storageKeyB,
          bytes: BigInt(savedB.bytes),
          sha256: savedB.sha256,
          meta: { mimeType: "image/png", url: `/api/uploads/${assetBId}` },
        },
      }),
    )

    // B 租户创建一条自定义工作流
    const wfCreated = await createTenantWorkflow({
      tenantId: tidB,
      actorUserId: userB.id,
      id: wfBId,
      title: "租户 B 私有工作流",
      steps: [
        {
          id: `${wfBId}-step-1`,
          seq: 1,
          sequenceLabel: "步骤 1",
          title: "私有步骤",
          visiblePrompt: "测试",
          modelId: "gemini-nano-banana-2",
          modelRouteId: "beauty-main",
          aspectRatio: "3:4",
          imageSize: "2K",
          generateCount: 1,
          dependsOn: [],
        },
      ],
    })
    assert("prepareWorkflow", wfCreated.status === "ok")

    // ---------------- T01：A 租户读 B 租户 asset → null / 404 ----------------
    console.log("\n[T01] A 租户读 B 租户 asset → 404")
    const aReadsB = await getUserAssetDetail(tidA, userA.id, assetBId)
    const aRawSelectB = await withTenant(tidA, (db) => db.asset.findUnique({ where: { id: assetBId } }))
    const bReadsOwn = await getUserAssetDetail(tidB, userB.id, assetBId)
    assert("readAsset", aReadsB === null && aRawSelectB === null && bReadsOwn?.id === assetBId)

    // ---------------- T02：A 租户改 B 租户 member role → 拒绝 / 403 ----------------
    console.log("\n[T02] A 租户改 B 租户 member role → 403")
    const crossRoleUpdate = await updateTenantMemberRole({
      tenantId: tidA,
      targetUserId: userB.id,
      role: "viewer",
      actorUserId: userA.id,
    })
    const bRoleAfter = await withTenant(tidB, (db) =>
      db.tenantMember.findFirst({ where: { tenantId: tidB, userId: userB.id }, select: { role: true } }),
    )
    assert(
      "editMember",
      crossRoleUpdate === null && bRoleAfter?.role === "tenant_owner",
      `role=${bRoleAfter?.role}`,
    )

    // ---------------- T03：A 租户删 B 租户 workflow → false / 404 ----------------
    console.log("\n[T03] A 租户删 B 租户 workflow → 404")
    const aDeletesB = await deleteTenantWorkflow(tidA, wfBId, userA.id)
    const bWfStillExists = await withTenant(tidB, (db) =>
      db.workflow.findFirst({ where: { id: wfBId, tenantId: tidB }, select: { id: true } }),
    )
    assert("deleteWorkflow", !aDeletesB && bWfStillExists?.id === wfBId)

    // ---------------- T04：不设 app.tenant_id 直接查 → 0 行 + 跨租户写抛错 ----------------
    console.log("\n[T04] 直连数据库不设 app.tenant_id（app_rw 角色）→ 0 行")
    const noTenantCounts = await withAppRoleNoTenant(async (db) => {
      const [
        assets,
        tasks,
        creditAccounts,
        creditLedger,
        members,
        runs,
        recharges,
        audits,
        tenantWorkflows,
      ] = await Promise.all([
        db.asset.count(),
        db.task.count(),
        db.creditAccount.count(),
        db.creditLedger.count(),
        db.tenantMember.count(),
        db.workflowRun.count(),
        db.rechargeOrder.count(),
        db.auditLog.count(),
        db.workflow.count({ where: { tenantId: { not: null } } }),
      ])
      return {
        assets,
        tasks,
        creditAccounts,
        creditLedger,
        members,
        runs,
        recharges,
        audits,
        tenantWorkflows,
      }
    })
    const allZero = Object.values(noTenantCounts).every((n) => n === 0)
    assert(
      "emptyTenant",
      allZero,
      JSON.stringify(noTenantCounts),
    )

    // 验证不调用 set_config（真正未设置 GUC）也严格返回 0 行
    const unsetAssetCount = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL ROLE app_rw")
      return tx.asset.count()
    })
    assert("unsetTenant", unsetAssetCount === 0, `count=${unsetAssetCount}`)

    // 验证 A 租户上下文下强行 INSERT tenantId=B 被 PostgreSQL RLS 拒绝
    let crossInsertBlocked = false
    try {
      await withTenant(tidA, (db) =>
        db.asset.create({
          data: {
            tenantId: tidB,
            userId: userA.id,
            folder: "/",
            storageKey: `tenants/${tidB}/assets/spoof.webp`,
          },
        }),
      )
    } catch {
      crossInsertBlocked = true
    }
    assert("crossInsert", crossInsertBlocked)

    // ---------------- T05：预签名 URL 换 tenant 前缀 → 403 ----------------
    console.log("\n[T05] 预签名 URL 换 tenant 前缀 → 403")
    const signedA = signTenantStorageUrl({ tenantId: tidA, storageKey: storageKeyA, secret })
    let t05Code = ""
    let t05Status = 0
    try {
      verifyTenantStorageUrl({
        key: storageKeyB, // 换成租户 B 前缀
        tid: tidA,
        exp: String(signedA.exp),
        sig: signedA.sig,
        sessionTenantId: tidA,
        secret,
      })
    } catch (e) {
      if (e instanceof AppError) {
        t05Code = e.code
        t05Status = e.status
      }
    }
    assert(
      "storageSignature",
      t05Status === 403 && t05Code === "TENANT_FORBIDDEN",
      `status=${t05Status} code=${t05Code}`,
    )

    // ---------------- T06：缓存键带租户前缀，绝不穿透 ----------------
    console.log("\n[T06] 缓存键带租户前缀，跨租户绝不命中")
    const cacheTag = `iso-${tag}`
    const fullKeyA = tenantCacheKey(tidA, "session-cache", cacheTag)
    const fullKeyB = tenantCacheKey(tidB, "session-cache", cacheTag)
    await tenantCacheSetEx(tidA, "session-cache", cacheTag, "tenant-a-only-value", 60)
    const readByA = await tenantCacheGet(tidA, "session-cache", cacheTag)
    const readByB = await tenantCacheGet(tidB, "session-cache", cacheTag)
    await tenantCacheDel(tidA, "session-cache", cacheTag)
    assert(
      "cache",
      fullKeyA.startsWith(`t:${tidA}:`) &&
        fullKeyB.startsWith(`t:${tidB}:`) &&
        readByA === "tenant-a-only-value" &&
        readByB === null,
      `keyA=${fullKeyA}`,
    )

    // ---------------- 可选端到端 HTTP 实测（针对运行中的 Next.js 服务端） ----------------
    if (baseUrl) {
      console.log(`\n[HTTP E2E] 端到端实测 ${baseUrl} (T01 / T02 / T03 / T05)`)
      const now = new Date()
      const expiresAt = new Date(now.getTime() + 3600_000)
      const tokA = issueToken(secret)
      const tokB = issueToken(secret)
      await openExclusiveSession({ userId: userA.id, tokenHash: tokA.tokenHash, clientKind: "desktop", expiresAt, now })
      await openExclusiveSession({ userId: userB.id, tokenHash: tokB.tokenHash, clientKind: "desktop", expiresAt, now })
      const cookieA = `${SESSION_COOKIE}=${tokA.cookieValue}`
      const cookieB = `${SESSION_COOKIE}=${tokB.cookieValue}`

      // T01 HTTP: A 读 B asset → 404；A 下载 B asset → 404；A 读 B upload → 404；B 读自己 → 200
      const rT01Asset = await request(`${baseUrl}/api/assets/${assetBId}`, { headers: { Cookie: cookieA } })
      const rT01Dl = await request(`${baseUrl}/api/assets/${assetBId}/download?preview=1`, { headers: { Cookie: cookieA } })
      const rT01Up = await request(`${baseUrl}/api/uploads/${assetBId}`, { headers: { Cookie: cookieA } })
      const rT01Own = await request(`${baseUrl}/api/assets/${assetBId}`, { headers: { Cookie: cookieB } })
      assert(
        "httpAsset",
        rT01Asset.status === 404 && rT01Dl.status === 404 && rT01Up.status === 404 && rT01Own.status === 200,
        `asset=${rT01Asset.status} dl=${rT01Dl.status} up=${rT01Up.status} own=${rT01Own.status}`,
      )

      // T02 HTTP: A 改 B member role → 403 TENANT_FORBIDDEN
      const rT02 = await request(`${baseUrl}/api/tenants/members/${userB.id}`, {
        method: "PATCH",
        headers: { Cookie: cookieA, "Content-Type": "application/json" },
        body: JSON.stringify({ role: "viewer" }),
      })
      const rT02Json = (await rT02.json().catch(() => ({}))) as { code?: string }
      assert(
        "httpMember",
        rT02.status === 403 && rT02Json.code === "TENANT_FORBIDDEN",
        `status=${rT02.status} code=${rT02Json.code}`,
      )

      // T03 HTTP: A 删 B workflow → 404；B 删自己 → 200
      const rT03Cross = await request(`${baseUrl}/api/tenants/workflows/${wfBId}`, {
        method: "DELETE",
        headers: { Cookie: cookieA },
      })
      const rT03Own = await request(`${baseUrl}/api/tenants/workflows/${wfBId}`, {
        method: "DELETE",
        headers: { Cookie: cookieB },
      })
      assert(
        "httpWorkflow",
        rT03Cross.status === 404 && rT03Own.status === 200,
        `cross=${rT03Cross.status} own=${rT03Own.status}`,
      )

      // T05 HTTP: A 申请预签名 URL → 原链 200，换 tenant 前缀成 B → 403 TENANT_FORBIDDEN
      const rPresign = await request(`${baseUrl}/api/storage/presign?assetId=${assetAId}`, {
        headers: { Cookie: cookieA },
      })
      const presignJson = (await rPresign.json().catch(() => ({}))) as { url?: string; storageKey?: string }
      const validSignedUrl = presignJson.url ?? ""
      const rObjOk = await request(`${baseUrl}${validSignedUrl}`, { headers: { Cookie: cookieA } })
      const tamperedUrl = validSignedUrl.replace(encodeURIComponent(storageKeyA), encodeURIComponent(storageKeyB))
      const rObjTamper = await request(`${baseUrl}${tamperedUrl}`, { headers: { Cookie: cookieA } })
      const rObjTamperJson = (await rObjTamper.json().catch(() => ({}))) as { code?: string }
      const rObjCrossSession = await request(`${baseUrl}${validSignedUrl}`, { headers: { Cookie: cookieB } })
      assert(
        "httpStorage",
        rPresign.status === 200 &&
          rObjOk.status === 200 &&
          rObjTamper.status === 403 &&
          rObjTamperJson.code === "TENANT_FORBIDDEN" &&
          rObjCrossSession.status === 403,
        `presign=${rPresign.status} ok=${rObjOk.status} tamper=${rObjTamper.status}/${rObjTamperJson.code} cross=${rObjCrossSession.status}`,
      )
    }
  } finally {
    if (storageKeyA) await deleteTenantUploadFile(tidA, storageKeyA).catch(() => {})
    if (storageKeyB) await deleteTenantUploadFile(tidB, storageKeyB).catch(() => {})
    for (const tid of [tidA, tidB]) {
      await withTenant(tid, async (db) => {
        await db.workflow.deleteMany({ where: { tenantId: tid } })
        await db.asset.deleteMany({ where: { tenantId: tid } })
        await db.auditLog.deleteMany({ where: { tenantId: tid } })
        await db.creditLedger.deleteMany({ where: { tenantId: tid } })
        await db.creditAccount.deleteMany({ where: { tenantId: tid } })
        await db.tenantMember.deleteMany({ where: { tenantId: tid } })
      }).catch(() => {})
    }
    await prisma.session.deleteMany({ where: { userId: { in: [userA.id, userB.id] } } }).catch(() => {})
    await prisma.user.deleteMany({ where: { id: { in: [userA.id, userB.id] } } }).catch(() => {})
    await prisma.tenant.deleteMany({ where: { id: { in: [tidA, tidB] } } }).catch(() => {})
  }
}

async function run() {
  let aborted = false
  try {
    await main().finally(() => prisma.$disconnect())
  } catch (error) {
    aborted = true
    console.error("隔离验收执行异常", error)
  }

  if (!baseUrl) {
    for (const key of httpCases) record(key, "SKIP", "未配置 ISOLATION_BASE_URL")
  }
  const unfinished = (Object.keys(cases) as Case[]).filter((key) => !outcomes.has(key))
  unfinished.forEach((key, index) => {
    if (!aborted) record(key, "FAIL", "用例没有记录执行结果")
    else if (index === 0) record(key, "FAIL", "用例或前置步骤执行异常")
    else record(key, "SKIP", "前置步骤失败，套件已中断")
  })

  const verdicts = [...outcomes.values()]
  const count = (outcome: Outcome) => verdicts.filter((value) => value === outcome).length
  console.log(`\n${"─".repeat(56)}`)
  console.log(`隔离：通过 ${count("PASS")}　失败 ${count("FAIL")}　跳过 ${count("SKIP")}　总计 ${verdicts.length}`)
  process.exitCode = aborted || count("FAIL") > 0 ? 1 : 0
}

void run()
