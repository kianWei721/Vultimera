/**
 * Vitest 入口：支持 `pnpm exec vitest run tests/isolation` 直接执行 T01–T06 隔离用例。
 */
import "../../packages/db/scripts/load-env"
import { randomUUID } from "node:crypto"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { AppError } from "../../packages/shared/src/index"
import {
  createTenantWorkflow,
  deleteTenantWorkflow,
  ensurePersonalWorkspace,
  getUserAssetDetail,
  prisma,
  updateTenantMemberRole,
  withAppRoleNoTenant,
  withTenant,
} from "../../packages/db/src/index"
import {
  signTenantStorageUrl,
  tenantAssetStorageKey,
  tenantCacheGet,
  tenantCacheKey,
  tenantCacheSetEx,
  verifyTenantStorageUrl,
} from "../../apps/web/lib/tenant"

const SECRET = "vitest-t17-isolation-secret-0123456789"

describe("PRD §12.1 多租户隔离契约（T01–T06）", () => {
  const tag = `${Date.now()}-${Math.floor(Math.random() * 1000)}`
  let userAId = ""
  let userBId = ""
  let tidA = ""
  let tidB = ""
  const assetAId = randomUUID()
  const assetBId = randomUUID()
  const wfBId = `vitest-iso-wf-b-${tag}`

  beforeAll(async () => {
    const userA = await prisma.user.create({
      data: { email: `viso-a-${tag}@motoidea.test`, nickname: "VIsoA", permanentAccess: true },
    })
    const userB = await prisma.user.create({
      data: { email: `viso-b-${tag}@motoidea.test`, nickname: "VIsoB", permanentAccess: true },
    })
    userAId = userA.id
    userBId = userB.id

    const wsA = await ensurePersonalWorkspace(userA.id, userA.nickname)
    const wsB = await ensurePersonalWorkspace(userB.id, userB.nickname)
    tidA = wsA.tenantId
    tidB = wsB.tenantId

    await withTenant(tidA, (db) =>
      db.asset.create({
        data: {
          id: assetAId,
          tenantId: tidA,
          userId: userAId,
          folder: "/uploads",
          storageKey: tenantAssetStorageKey(tidA, assetAId, "webp"),
        },
      }),
    )
    await withTenant(tidB, (db) =>
      db.asset.create({
        data: {
          id: assetBId,
          tenantId: tidB,
          userId: userBId,
          folder: "/uploads",
          storageKey: tenantAssetStorageKey(tidB, assetBId, "webp"),
        },
      }),
    )

    const wfRes = await createTenantWorkflow({
      tenantId: tidB,
      actorUserId: userBId,
      id: wfBId,
      title: "租户 B 工作流",
      steps: [
        {
          id: `${wfBId}-s1`,
          seq: 1,
          sequenceLabel: "步骤 1",
          title: "步骤一",
          visiblePrompt: "",
          modelId: "gemini-nano-banana-2",
          modelRouteId: "beauty-main",
          aspectRatio: "3:4",
          imageSize: "2K",
          generateCount: 1,
          dependsOn: [],
        },
      ],
    })
    expect(wfRes.status).toBe("ok")
  })

  afterAll(async () => {
    for (const tid of [tidA, tidB]) {
      if (!tid) continue
      await withTenant(tid, async (db) => {
        await db.workflow.deleteMany({ where: { tenantId: tid } })
        await db.asset.deleteMany({ where: { tenantId: tid } })
        await db.auditLog.deleteMany({ where: { tenantId: tid } })
        await db.creditLedger.deleteMany({ where: { tenantId: tid } })
        await db.creditAccount.deleteMany({ where: { tenantId: tid } })
        await db.tenantMember.deleteMany({ where: { tenantId: tid } })
      }).catch(() => {})
    }
    if (userAId || userBId) {
      await prisma.user.deleteMany({ where: { id: { in: [userAId, userBId].filter(Boolean) } } }).catch(() => {})
    }
    if (tidA || tidB) {
      await prisma.tenant.deleteMany({ where: { id: { in: [tidA, tidB].filter(Boolean) } } }).catch(() => {})
    }
    await prisma.$disconnect()
  })

  it("T01 A 租户读 B 租户 asset 被 RLS 隔离返回 null（API 层转 404）", async () => {
    expect(await getUserAssetDetail(tidA, userAId, assetBId)).toBeNull()
    expect(await withTenant(tidA, (db) => db.asset.findUnique({ where: { id: assetBId } }))).toBeNull()
    expect((await getUserAssetDetail(tidB, userBId, assetBId))?.id).toBe(assetBId)
  })

  it("T02 A 租户改 B 租户 member role 被隔离拒绝（API 层转 403）", async () => {
    const res = await updateTenantMemberRole({
      tenantId: tidA,
      targetUserId: userBId,
      role: "viewer",
      actorUserId: userAId,
    })
    expect(res).toBeNull()
    const memberB = await withTenant(tidB, (db) =>
      db.tenantMember.findFirst({ where: { tenantId: tidB, userId: userBId }, select: { role: true } }),
    )
    expect(memberB?.role).toBe("tenant_owner")
  })

  it("T03 A 租户删 B 租户 workflow 返回 false（API 层转 404）", async () => {
    expect(await deleteTenantWorkflow(tidA, wfBId, userAId)).toBe(false)
    const stillThere = await withTenant(tidB, (db) =>
      db.workflow.findFirst({ where: { id: wfBId, tenantId: tidB }, select: { id: true } }),
    )
    expect(stillThere?.id).toBe(wfBId)
  })

  it("T04 不设 app.tenant_id 直接查返回 0 行（fail-closed）且跨租户写抛错", async () => {
    const counts = await withAppRoleNoTenant(async (db) => ({
      assets: await db.asset.count(),
      creditAccounts: await db.creditAccount.count(),
      tenantMembers: await db.tenantMember.count(),
      workflowRuns: await db.workflowRun.count(),
      tenantWorkflows: await db.workflow.count({ where: { tenantId: { not: null } } }),
    }))
    expect(counts).toEqual({
      assets: 0,
      creditAccounts: 0,
      tenantMembers: 0,
      workflowRuns: 0,
      tenantWorkflows: 0,
    })

    await expect(
      withTenant(tidA, (db) =>
        db.asset.create({
          data: {
            tenantId: tidB,
            userId: userAId,
            folder: "/",
            storageKey: `tenants/${tidB}/assets/spoof.webp`,
          },
        }),
      ),
    ).rejects.toThrow()
  })

  it("T05 预签名 URL 换 tenant 前缀抛 403 TENANT_FORBIDDEN", () => {
    const keyA = tenantAssetStorageKey(tidA, assetAId, "webp")
    const keyB = tenantAssetStorageKey(tidB, assetBId, "webp")
    const signed = signTenantStorageUrl({ tenantId: tidA, storageKey: keyA, secret: SECRET })

    let err: unknown
    try {
      verifyTenantStorageUrl({
        key: keyB,
        tid: tidA,
        exp: String(signed.exp),
        sig: signed.sig,
        sessionTenantId: tidA,
        secret: SECRET,
      })
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(AppError)
    expect((err as AppError).status).toBe(403)
    expect((err as AppError).code).toBe("TENANT_FORBIDDEN")
  })

  it("T06 缓存键强制租户前缀，跨租户不命中", async () => {
    const kA = tenantCacheKey(tidA, "catalog", "default")
    const kB = tenantCacheKey(tidB, "catalog", "default")
    expect(kA).toBe(`t:${tidA}:catalog:default`)
    expect(kB).toBe(`t:${tidB}:catalog:default`)

    await tenantCacheSetEx(tidA, "catalog", "default", "val-a", 60)
    expect(await tenantCacheGet(tidA, "catalog", "default")).toBe("val-a")
    expect(await tenantCacheGet(tidB, "catalog", "default")).toBeNull()
  })
})
