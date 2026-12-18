/**
 * 多租户上下文、存储前缀校验、预签名 URL 验签与租户缓存键（T17，PRD §8.1 / §12.1）。
 *
 * 三层隔离在 Web 层的落点：
 *   1) 租户入口解析：支持 TENANT_ENTRY=subdomain（{slug}.domain）与 path（/t/{slug}/...）
 *   2) 存储层：对象 key 强制 `tenants/{tid}/assets/{id}.{ext}`；预签名 URL 绑定 tid + key + exp，
 *      任何篡改 tenant 前缀或跨租户访问一律抛 403 TENANT_FORBIDDEN（T05）
 *   3) 缓存层：所有租户缓存键强制 `t:{tid}:{namespace}:{key}`，杜绝跨租户缓存穿透（T06）
 */
import { createHmac, timingSafeEqual } from "node:crypto"
import { AppError, TENANT_MESSAGE } from "@moto/shared"
import { kvDel, kvGet, kvSetEx } from "./redis-store"
import { sessionSecret } from "./session-token"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/i
const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._:-]+$/

export type TenantEntryMode = "path" | "subdomain"

export interface ParsedTenantEntry {
  mode: TenantEntryMode
  slug: string | null
  rewrittenPathname: string
}

export function isTenantUuid(value: string): boolean {
  return UUID_RE.test(value)
}

export function resolveTenantEntryMode(raw = process.env.TENANT_ENTRY): TenantEntryMode {
  return raw?.trim().toLowerCase() === "subdomain" ? "subdomain" : "path"
}

/**
 * 解析租户入口（subdomain 或 path 模式）：
 *   - path: /t/{slug}/generate → slug={slug}, rewrittenPathname=/generate
 *   - subdomain: {slug}.{baseDomain} → slug={slug}, rewrittenPathname=原路径
 */
export function parseTenantEntry(input: {
  host: string | null
  pathname: string
  mode?: TenantEntryMode
  baseDomain?: string | null
}): ParsedTenantEntry {
  const mode = input.mode ?? resolveTenantEntryMode()

  if (mode === "path") {
    const match = /^\/t\/([a-z0-9][a-z0-9-]{1,62})(\/.*)?$/i.exec(input.pathname)
    if (match) {
      const slug = match[1]!.toLowerCase()
      const tail = match[2] || "/generate"
      return { mode, slug, rewrittenPathname: tail }
    }
    return { mode, slug: null, rewrittenPathname: input.pathname }
  }

  const base = (input.baseDomain ?? process.env.TENANT_BASE_DOMAIN ?? "").trim().toLowerCase()
  const hostNoPort = (input.host ?? "").split(":")[0]?.trim().toLowerCase() ?? ""
  if (base && hostNoPort.endsWith(`.${base}`)) {
    const candidate = hostNoPort.slice(0, -(base.length + 1))
    if (SLUG_RE.test(candidate) && candidate !== "www") {
      return { mode, slug: candidate, rewrittenPathname: input.pathname }
    }
  }
  return { mode, slug: null, rewrittenPathname: input.pathname }
}

/** 构造标准租户对象存储 key：tenants/{tenantId}/assets/{assetId}.{ext} */
export function tenantAssetStorageKey(
  tenantId: string,
  assetId: string,
  ext: "webp" | "png" | "jpg" = "webp",
): string {
  if (!isTenantUuid(tenantId)) {
    throw new AppError("INVALID_PARAM", TENANT_MESSAGE.invalidTenantId)
  }
  if (!isTenantUuid(assetId)) {
    throw new AppError("INVALID_PARAM")
  }
  return `tenants/${tenantId}/assets/${assetId}.${ext}`
}

/** 从对象存储 key 提取租户前缀 ID（支持 tenants/{tid}/assets/... 与旧 tenants/{tid}/uploads/...） */
export function extractTenantIdFromStorageKey(storageKey: string): string | null {
  const match = /^tenants\/([0-9a-f-]{36})\/(assets|uploads|store)\/[a-zA-Z0-9._/-]+$/i.exec(storageKey)
  if (!match) return null
  const tid = match[1]!
  if (!isTenantUuid(tid) || storageKey.includes("..")) return null
  return tid
}

/** 强校验对象存储 key 归属当前租户，不匹配直接抛 403 TENANT_FORBIDDEN */
export function assertStorageKeyBelongsToTenant(tenantId: string, storageKey: string): void {
  const keyTenantId = extractTenantIdFromStorageKey(storageKey)
  if (!keyTenantId || keyTenantId.toLowerCase() !== tenantId.toLowerCase()) {
    throw new AppError("TENANT_FORBIDDEN")
  }
}

function computeStorageSignature(tenantId: string, storageKey: string, expMs: number, secret: string): string {
  return createHmac("sha256", secret)
    .update(`${tenantId.toLowerCase()}\n${storageKey}\n${expMs}`)
    .digest("base64url")
}

export interface SignedTenantStorageUrl {
  url: string
  storageKey: string
  tenantId: string
  expiresAt: string
  exp: number
  sig: string
}

/** 为租户对象签发带租户前缀绑定的预签名读取 URL */
export function signTenantStorageUrl(input: {
  tenantId: string
  storageKey: string
  expiresInSec?: number
  secret?: string
  nowMs?: number
}): SignedTenantStorageUrl {
  assertStorageKeyBelongsToTenant(input.tenantId, input.storageKey)
  const ttlSec = Math.max(10, Math.min(3600, input.expiresInSec ?? 300))
  const nowMs = input.nowMs ?? Date.now()
  const exp = nowMs + ttlSec * 1000
  const sig = computeStorageSignature(input.tenantId, input.storageKey, exp, input.secret ?? sessionSecret())

  const params = new URLSearchParams({
    key: input.storageKey,
    tid: input.tenantId,
    exp: String(exp),
    sig,
  })
  return {
    url: `/api/storage/object?${params.toString()}`,
    storageKey: input.storageKey,
    tenantId: input.tenantId,
    expiresAt: new Date(exp).toISOString(),
    exp,
    sig,
  }
}

/**
 * 校验预签名 URL（T05）：
 *   - key 必须合法且包含 tenants/{keyTid}/... 前缀
 *   - keyTid 必须等于 tid；若存在 sessionTenantId，两者还必须等于 sessionTenantId
 *   - HMAC 签名必须与 (tid, key, exp) 严格匹配且未过期
 *   - 任何跨租户前缀替换、篡改或会话不匹配一律抛 403 TENANT_FORBIDDEN
 */
export function verifyTenantStorageUrl(input: {
  key: string | null
  tid: string | null
  exp: string | null
  sig: string | null
  sessionTenantId?: string | null
  secret?: string
  nowMs?: number
}): { tenantId: string; storageKey: string } {
  const key = input.key?.trim() ?? ""
  const tid = input.tid?.trim() ?? ""
  const sig = input.sig?.trim() ?? ""
  const expNum = input.exp ? Number(input.exp) : Number.NaN

  if (!key || !tid || !sig || !Number.isFinite(expNum)) {
    throw new AppError("TENANT_FORBIDDEN")
  }

  const keyTenantId = extractTenantIdFromStorageKey(key)
  if (!keyTenantId || !isTenantUuid(tid)) {
    throw new AppError("TENANT_FORBIDDEN")
  }

  // 核心隔离校验：URL 中的 key 前缀租户必须与签名租户、当前会话租户三者完全一致
  if (keyTenantId.toLowerCase() !== tid.toLowerCase()) {
    throw new AppError("TENANT_FORBIDDEN")
  }
  if (input.sessionTenantId && input.sessionTenantId.toLowerCase() !== tid.toLowerCase()) {
    throw new AppError("TENANT_FORBIDDEN")
  }

  const nowMs = input.nowMs ?? Date.now()
  if (expNum <= nowMs) {
    throw new AppError("TENANT_FORBIDDEN", TENANT_MESSAGE.presignExpired)
  }

  const expected = computeStorageSignature(tid, key, expNum, input.secret ?? sessionSecret())
  const actualBuf = Buffer.from(sig, "utf8")
  const expectedBuf = Buffer.from(expected, "utf8")
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    throw new AppError("TENANT_FORBIDDEN")
  }

  return { tenantId: tid, storageKey: key }
}

/** 构造租户隔离缓存键：t:{tenantId}:{namespace}:{key}（T06） */
export function tenantCacheKey(tenantId: string, namespace: string, key: string): string {
  if (!isTenantUuid(tenantId)) {
    throw new AppError("INVALID_PARAM", TENANT_MESSAGE.invalidTenantId)
  }
  const ns = namespace.trim()
  const k = key.trim()
  if (!ns || !k || !SAFE_SEGMENT_RE.test(ns) || !SAFE_SEGMENT_RE.test(k)) {
    throw new AppError("INVALID_PARAM")
  }
  return `t:${tenantId.toLowerCase()}:${ns}:${k}`
}

export async function tenantCacheSetEx(
  tenantId: string,
  namespace: string,
  key: string,
  value: string,
  ttlSeconds: number,
): Promise<string> {
  const fullKey = tenantCacheKey(tenantId, namespace, key)
  await kvSetEx(fullKey, value, ttlSeconds)
  return fullKey
}

export async function tenantCacheGet(
  tenantId: string,
  namespace: string,
  key: string,
): Promise<string | null> {
  const fullKey = tenantCacheKey(tenantId, namespace, key)
  return kvGet(fullKey)
}

export async function tenantCacheDel(
  tenantId: string,
  namespace: string,
  key: string,
): Promise<void> {
  const fullKey = tenantCacheKey(tenantId, namespace, key)
  await kvDel(fullKey)
}
