import {
  DEFAULT_STORE_BASE_POINTS,
  STORE_CATEGORY_IDS,
  STORE_CATEGORY_LABEL,
  type BeautyStoreDTO,
  type StoreCategoryId,
  type StoreProductDTO,
  type StorePurchaseDTO,
  type StoreTier,
} from "@moto/shared"

export interface StoreCatalogProduct {
  id: string
  code: string
  title: string
  categoryId: string
  coverUrl: string | null
  description?: string | null
  baseAssetCount?: number
  proAssetCount?: number
  basePoints: number
  proPoints: number
}

type DeliveredAssets = Pick<StoreProductDTO, "baseAssetUrls" | "proAssetUrls">

export function storeRefreshWindow(now: Date) {
  const nextRefresh = new Date(now)
  nextRefresh.setUTCHours(24, 0, 0, 0)
  return {
    refreshKey: now.toISOString().slice(0, 10),
    nextRefreshAt: nextRefresh.toISOString(),
  }
}

export function storeTierPrice(
  product: Pick<StoreCatalogProduct, "basePoints" | "proPoints">,
  tier: StoreTier,
): number {
  return tier === "base" ? product.basePoints || DEFAULT_STORE_BASE_POINTS : product.proPoints
}

export function buildStoreCatalog(
  products: readonly StoreCatalogProduct[],
  purchases: StorePurchaseDTO[],
  deliveries: ReadonlyMap<string, DeliveredAssets>,
  category: StoreCategoryId,
  now: Date = new Date(),
): BeautyStoreDTO {
  const visibleProducts: StoreProductDTO[] = []
  const categories = STORE_CATEGORY_IDS.map((id) => ({
    id,
    label: STORE_CATEGORY_LABEL[id],
    availableCount: 0,
  }))
  const categoryMap = new Map(categories.map((item) => [item.id, item]))

  for (const product of products) {
    const entry = categoryMap.get(product.categoryId as StoreCategoryId)
    if (!entry) continue
    entry.availableCount++
    if (entry.id !== category) continue
    visibleProducts.push({
      id: product.id,
      code: product.code,
      title: product.title,
      categoryId: entry.id,
      description: product.description ?? null,
      coverImage: product.coverUrl,
      basePricePoints: storeTierPrice(product, "base"),
      proPricePoints: storeTierPrice(product, "pro"),
      baseAssetCount: product.baseAssetCount ?? 0,
      proAssetCount: product.proAssetCount ?? 0,
      ...deliveries.get(product.id),
    })
  }

  return {
    categories,
    activeCategoryId: category,
    ...storeRefreshWindow(now),
    backgroundMedia: [],
    backgroundVideos: [],
    products: visibleProducts,
    purchases,
  }
}
