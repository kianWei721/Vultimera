import { createHash } from "node:crypto"
import { AppError } from "@moto/shared"
import { assertStorageKeyBelongsToTenant, extractTenantIdFromStorageKey, tenantAssetStorageKey } from "../tenant"
import { localDriver, readLocalObject } from "./local"
import type { ObjectMethod, StorageDriver } from "./types"

export { signTenantStorageUrl as signGetUrl } from "../tenant"

const STORE_FILE = /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.webp(?![\s\S])/
const MAX_STORE_BYTES = 300 * 1024
const SYSTEM_STORE_PREFIX = "store/system/"

function storageDriverName(): "local" | "s3" {
  const value = process.env.STORAGE_DRIVER?.trim() || "local"
  if (value !== "local" && value !== "s3") throw new Error("STORAGE_DRIVER 必须为 local 或 s3")
  return value
}

async function storageDriver(): Promise<StorageDriver> {
  return storageDriverName() === "local" ? localDriver : (await import("./s3")).s3Driver()
}

function canonicalSegments(key: string): boolean {
  return key.split("/").every((part) => part !== "" && part !== "." && part !== "..")
}

export function keyBelongsToTenant(tenantId: string, key: string): boolean {
  return extractTenantIdFromStorageKey(key)?.toLowerCase() === tenantId.toLowerCase() && canonicalSegments(key)
}

function requireTenantKey(tenantId: string, key: string): void {
  assertStorageKeyBelongsToTenant(tenantId, key)
  if (!canonicalSegments(key)) throw new AppError("TENANT_FORBIDDEN")
}

export function isStoreAssetKey(tenantId: string | null, key: string): boolean {
  const prefix = tenantId === null ? SYSTEM_STORE_PREFIX : `tenants/${tenantId}/store/`
  return key.startsWith(prefix) && STORE_FILE.test(key.slice(prefix.length))
}

export async function putFile(tenantId: string, key: string, data: Buffer, contentType: string): Promise<void> {
  requireTenantKey(tenantId, key)
  // 商城素材的生命周期由商品目录管理。
  if (isStoreAssetKey(tenantId, key)) throw new AppError("TENANT_FORBIDDEN")
  await (await storageDriver()).putFile(key, data, contentType)
}

export async function getFile(tenantId: string, key: string): Promise<Buffer | null> {
  requireTenantKey(tenantId, key)
  return (await storageDriver()).getFile(key)
}

export async function removeFile(tenantId: string, key: string): Promise<void> {
  requireTenantKey(tenantId, key)
  if (isStoreAssetKey(tenantId, key)) return
  await (await storageDriver()).removeFile(key)
}

export async function readSignedTenantObject(tenantId: string, key: string, method: ObjectMethod) {
  requireTenantKey(tenantId, key)
  return storageDriverName() === "local"
    ? readLocalObject(key, method)
    : (await import("./s3")).readS3SignedObject(key, method)
}

export async function saveTenantUploadFile(input: {
  tenantId: string
  assetId: string
  ext: "png" | "jpg" | "webp"
  buffer: Buffer
}): Promise<{ storageKey: string; sha256: string; bytes: number }> {
  const storageKey = tenantAssetStorageKey(input.tenantId, input.assetId, input.ext)
  const contentType = input.ext === "jpg" ? "image/jpeg" : `image/${input.ext}`
  await putFile(input.tenantId, storageKey, input.buffer, contentType)
  const sha256 = createHash("sha256").update(input.buffer).digest("hex")
  return { storageKey, sha256, bytes: input.buffer.byteLength }
}

export { getFile as readTenantUploadFile, removeFile as deleteTenantUploadFile }

function isStillWebp(data: Buffer): boolean {
  if (
    data.length < 20 || data.length > MAX_STORE_BYTES ||
    data.toString("ascii", 0, 4) !== "RIFF" || data.toString("ascii", 8, 12) !== "WEBP" ||
    data.readUInt32LE(4) + 8 !== data.length
  ) return false

  let hasImage = false
  let offset = 12
  while (offset + 8 <= data.length) {
    const tag = data.toString("ascii", offset, offset + 4)
    const size = data.readUInt32LE(offset + 4)
    const payload = offset + 8
    offset = payload + size + (size % 2)
    if (offset > data.length) return false
    if (tag === "VP8 " && size > 10 && data.readUIntBE(payload + 3, 3) === 0x9d012a) hasImage = true
    if (tag === "VP8L" && size > 5 && data[payload] === 0x2f) hasImage = true
  }
  return offset === data.length && hasImage
}

export async function readStoreAssetFile(tenantId: string, key: string): Promise<Buffer | null> {
  if (!isStoreAssetKey(null, key) && !isStoreAssetKey(tenantId, key)) return null
  const data = await (await storageDriver()).getFile(key, MAX_STORE_BYTES)
  return data && isStillWebp(data) ? data : null
}
