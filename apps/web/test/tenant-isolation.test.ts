import { beforeEach, describe, expect, it } from "vitest"
import { AppError } from "@moto/shared"
import { resetMemoryStore } from "../lib/redis-store"
import {
  assertStorageKeyBelongsToTenant,
  extractTenantIdFromStorageKey,
  parseTenantEntry,
  signTenantStorageUrl,
  tenantAssetStorageKey,
  tenantCacheGet,
  tenantCacheKey,
  tenantCacheSetEx,
  verifyTenantStorageUrl,
} from "../lib/tenant"

const TENANT_A = "11111111-1111-4111-8111-111111111111"
const TENANT_B = "22222222-2222-4222-8222-222222222222"
const ASSET_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const ASSET_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
const SECRET = "t17-unit-test-secret-0123456789abcdef"

describe("T17 multitenant entry, storage presign & cache isolation", () => {
  beforeEach(() => {
    resetMemoryStore()
  })

  it("支持 path（/t/{slug}/...）与 subdomain（{slug}.domain）两种租户入口", () => {
    expect(parseTenantEntry({ host: "localhost:3000", pathname: "/t/clinic-a/generate", mode: "path" })).toEqual({
      mode: "path",
      slug: "clinic-a",
      rewrittenPathname: "/generate",
    })
    expect(parseTenantEntry({ host: "localhost:3000", pathname: "/t/clinic-a", mode: "path" })).toEqual({
      mode: "path",
      slug: "clinic-a",
      rewrittenPathname: "/generate",
    })
    expect(
      parseTenantEntry({
        host: "clinic-b.motoidea.cn:443",
        pathname: "/factory",
        mode: "subdomain",
        baseDomain: "motoidea.cn",
      }),
    ).toEqual({
      mode: "subdomain",
      slug: "clinic-b",
      rewrittenPathname: "/factory",
    })
    expect(
      parseTenantEntry({
        host: "www.motoidea.cn",
        pathname: "/factory",
        mode: "subdomain",
        baseDomain: "motoidea.cn",
      }).slug,
    ).toBeNull()
  })

  it("对象存储 key 强制 tenants/{tid}/assets/{id}.webp 前缀与归属校验", () => {
    const keyA = tenantAssetStorageKey(TENANT_A, ASSET_A, "webp")
    expect(keyA).toBe(`tenants/${TENANT_A}/assets/${ASSET_A}.webp`)
    expect(extractTenantIdFromStorageKey(keyA)).toBe(TENANT_A)
    expect(() => assertStorageKeyBelongsToTenant(TENANT_A, keyA)).not.toThrow()
    expect(() => assertStorageKeyBelongsToTenant(TENANT_B, keyA)).toThrow(AppError)
    try {
      assertStorageKeyBelongsToTenant(TENANT_B, keyA)
    } catch (err) {
      expect((err as AppError).status).toBe(403)
      expect((err as AppError).code).toBe("TENANT_FORBIDDEN")
    }
  })

  it("T05：预签名 URL 正常访问通过，换 tenant 前缀或跨租户会话一律 403 TENANT_FORBIDDEN", () => {
    const nowMs = 1_760_000_000_000
    const keyA = tenantAssetStorageKey(TENANT_A, ASSET_A, "webp")
    const keyB = tenantAssetStorageKey(TENANT_B, ASSET_B, "webp")
    const signed = signTenantStorageUrl({
      tenantId: TENANT_A,
      storageKey: keyA,
      expiresInSec: 300,
      secret: SECRET,
      nowMs,
    })

    // 正常访问通过
    expect(
      verifyTenantStorageUrl({
        key: keyA,
        tid: TENANT_A,
        exp: String(signed.exp),
        sig: signed.sig,
        sessionTenantId: TENANT_A,
        secret: SECRET,
        nowMs: nowMs + 1000,
      }),
    ).toEqual({ tenantId: TENANT_A, storageKey: keyA })

    // 篡改 1：只把 key 里的 tenant 前缀换成 B
    const tamperKeyOnly = () =>
      verifyTenantStorageUrl({
        key: keyB,
        tid: TENANT_A,
        exp: String(signed.exp),
        sig: signed.sig,
        sessionTenantId: TENANT_A,
        secret: SECRET,
        nowMs: nowMs + 1000,
      })
    expect(tamperKeyOnly).toThrow(AppError)
    try {
      tamperKeyOnly()
    } catch (e) {
      expect((e as AppError).status).toBe(403)
      expect((e as AppError).code).toBe("TENANT_FORBIDDEN")
    }

    // 篡改 2：同时把 key 与 tid 都换成 B（保留 A 的签名）
    const tamperBoth = () =>
      verifyTenantStorageUrl({
        key: keyB,
        tid: TENANT_B,
        exp: String(signed.exp),
        sig: signed.sig,
        sessionTenantId: TENANT_A,
        secret: SECRET,
        nowMs: nowMs + 1000,
      })
    expect(tamperBoth).toThrow(AppError)
    try {
      tamperBoth()
    } catch (e) {
      expect((e as AppError).status).toBe(403)
      expect((e as AppError).code).toBe("TENANT_FORBIDDEN")
    }

    // 篡改 3：用租户 B 的合法签名 URL，但携带租户 A 的会话访问
    const signedB = signTenantStorageUrl({
      tenantId: TENANT_B,
      storageKey: keyB,
      expiresInSec: 300,
      secret: SECRET,
      nowMs,
    })
    const crossSession = () =>
      verifyTenantStorageUrl({
        key: keyB,
        tid: TENANT_B,
        exp: String(signedB.exp),
        sig: signedB.sig,
        sessionTenantId: TENANT_A,
        secret: SECRET,
        nowMs: nowMs + 1000,
      })
    expect(crossSession).toThrow(AppError)
    try {
      crossSession()
    } catch (e) {
      expect((e as AppError).status).toBe(403)
      expect((e as AppError).code).toBe("TENANT_FORBIDDEN")
    }

    // 过期链接拒绝
    expect(() =>
      verifyTenantStorageUrl({
        key: keyA,
        tid: TENANT_A,
        exp: String(signed.exp),
        sig: signed.sig,
        sessionTenantId: TENANT_A,
        secret: SECRET,
        nowMs: signed.exp + 1,
      }),
    ).toThrow(AppError)
  })

  it("T06：租户缓存键带 t:{tid}: 前缀，同逻辑 key 绝不跨租户命中", async () => {
    const kA = tenantCacheKey(TENANT_A, "bootstrap", "catalog")
    const kB = tenantCacheKey(TENANT_B, "bootstrap", "catalog")
    expect(kA).toBe(`t:${TENANT_A}:bootstrap:catalog`)
    expect(kB).toBe(`t:${TENANT_B}:bootstrap:catalog`)
    expect(kA).not.toBe(kB)

    await tenantCacheSetEx(TENANT_A, "bootstrap", "catalog", "secret-tenant-a", 60)
    expect(await tenantCacheGet(TENANT_A, "bootstrap", "catalog")).toBe("secret-tenant-a")
    expect(await tenantCacheGet(TENANT_B, "bootstrap", "catalog")).toBeNull()
  })
})
