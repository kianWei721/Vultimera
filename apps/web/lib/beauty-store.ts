import { listStoreRecords, purchaseStoreProduct } from "@moto/db"
import { buildStoreCatalog, storeTierPrice } from "@moto/domain"
import { AppError, STORE_COPY, type StoreCategoryId, type StoreTier } from "@moto/shared"
import { isStoreAssetKey, readStoreAssetFile } from "./local-storage"
import type { AuthenticatedSession } from "./session"

function purchaseIdentity(session: AuthenticatedSession) {
  return { tenantId: session.tenantId, userId: session.user.id }
}

export async function loadBeautyStore(category: StoreCategoryId, session: AuthenticatedSession | null) {
  const { products, purchases, deliveries } = await listStoreRecords(session ? purchaseIdentity(session) : null)
  return buildStoreCatalog(products, purchases, deliveries, category)
}

function getTierStorageKeys(raw: unknown, tier: StoreTier, productTenantId: string | null): string[] {
  let values: unknown
  if (Array.isArray(raw)) {
    // 存量数组沿用基础档，双档使用同列保存的分档素材。
    values = tier === "base" ? raw : []
  } else if (raw && typeof raw === "object") {
    const field = tier === "base" ? "baseAssetUrls" : "proAssetUrls"
    values = (raw as Record<string, unknown>)[field]
  }
  if (!Array.isArray(values)) return []
  const keys: string[] = []
  for (const key of values) {
    if (typeof key !== "string" || !isStoreAssetKey(productTenantId, key)) return []
    keys.push(key)
  }
  return [...new Set(keys)]
}

export async function purchaseBeautyStoreOffer(
  session: AuthenticatedSession,
  productId: string,
  categoryId: StoreCategoryId,
  tier: StoreTier,
) {
  const { purchase, records } = await purchaseStoreProduct({
    ...purchaseIdentity(session),
    productId,
    categoryId,
    tier,
    prepareOffer: async (product) => {
      const points = storeTierPrice(product, tier)
      if (points <= 0) throw new AppError("STORE_TIER_UNAVAILABLE")
      const storageKeys = getTierStorageKeys(product.assetUrls, tier, product.tenantId)
      if (!storageKeys.length) throw new AppError("STORE_TIER_UNAVAILABLE")
      const assets = await Promise.all(storageKeys.map((key) => readStoreAssetFile(session.tenantId, key)))
      if (assets.some((asset) => !asset)) {
        throw new AppError("UPSTREAM_ERROR", STORE_COPY.deliveryUnavailable)
      }
      return { points, storageKeys }
    },
  })
  return {
    store: buildStoreCatalog(records.products, records.purchases, records.deliveries, categoryId),
    purchase,
  }
}
