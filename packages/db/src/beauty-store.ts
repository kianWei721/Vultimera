import { randomUUID } from "node:crypto"
import type { Prisma, PrismaClient } from "@prisma/client"
import { prisma, withTenant } from "./client"
import { systemStoreProductId } from "./store-product-id"

const PUBLIC_TENANT_ID = "00000000-0000-0000-0000-000000000000"

const productCatalogSelect = {
  id: true,
  code: true,
  title: true,
  categoryId: true,
  coverUrl: true,
  description: true,
  baseAssetCount: true,
  proAssetCount: true,
  basePoints: true,
  proPoints: true,
} as const

const adminProductSelect = { ...productCatalogSelect, enabled: true } as const
export type AdminStoreProduct = Prisma.StoreProductGetPayload<{ select: typeof adminProductSelect }>
export type AdminStoreProductFields = Omit<AdminStoreProduct, "id" | "code">
type StoreIdentity = { tenantId: string; userId: string }
const auditedProductValues = ["basePoints", "proPoints", "enabled"] as const

export function listSystemStoreProducts(tenantId: string, filter: { categoryId?: string; search?: string }) {
  return withTenant(tenantId, (db) => db.storeProduct.findMany({
    where: {
      tenantId: null,
      categoryId: filter.categoryId,
      code: filter.search ? { contains: filter.search, mode: "insensitive" } : undefined,
    },
    orderBy: [{ code: "asc" }, { id: "asc" }],
    select: adminProductSelect,
  }))
}

/** 仅供完成管理员鉴权的路由调用。系统商品和其审计均通过受信连接写入全局行。 */
export function createSystemStoreProduct(operator: StoreIdentity, input: AdminStoreProductFields & { code: string }) {
  const identity = { tenantId: null, code: input.code }
  return prisma.$transaction(async (db) => {
    // 先识别历史上使用其他主键的系统记录；并发新建由稳定主键兜底。
    const existing = await db.storeProduct.findFirst({ where: identity, select: { id: true } })
    if (existing) return null
    const id = systemStoreProductId(input.code)
    const created = await db.storeProduct.createMany({
      data: { ...input, ...identity, id },
      skipDuplicates: true,
    })
    if (created.count === 0) return null
    await db.auditLog.create({
      data: {
        tenantId: null,
        userId: operator.userId,
        action: "store_product.create",
        target: id,
        detail: { code: input.code, fields: Object.keys(input).filter((field) => field !== "code") },
      },
    })
    return { id }
  })
}

/** 仅供完成管理员鉴权的路由调用；锁定系统行，保证并发审计的前后值连续。 */
export function updateSystemStoreProduct(operator: StoreIdentity, id: string, patch: Partial<AdminStoreProductFields>) {
  return prisma.$transaction(async (db) => {
    const locked = await db.$queryRaw<{ id: string }[]>`
      SELECT id FROM store_products WHERE id = ${id}::uuid AND tenant_id IS NULL FOR UPDATE
    `
    if (locked.length === 0) return false
    const where = { id, tenantId: null }
    const before = await db.storeProduct.findUniqueOrThrow({ where, select: adminProductSelect })
    const fields = (Object.keys(patch) as (keyof AdminStoreProductFields)[]).filter((key) =>
      patch[key] !== undefined && patch[key] !== before[key],
    )
    if (fields.length === 0) return true

    const changes: Partial<Record<(typeof auditedProductValues)[number], { from: number | boolean; to: number | boolean }>> = {}
    for (const key of auditedProductValues) {
      const to = patch[key]
      if (to !== undefined && to !== before[key]) changes[key] = { from: before[key], to }
    }

    await db.storeProduct.update({ where, data: patch, select: { id: true } })
    await db.auditLog.create({
      data: {
        tenantId: null,
        userId: operator.userId,
        action: "store_product.update",
        target: id,
        detail: { fields, changes },
      },
    })
    return true
  })
}

function visibleStoreProducts(identity: StoreIdentity | null) {
  return identity ? { OR: [{ tenantId: null }, { tenantId: identity.tenantId }] } : { tenantId: null }
}

async function listStoreRecordsInTx(db: PrismaClient, identity: StoreIdentity | null) {
  const visible = visibleStoreProducts(identity)
  const purchases = identity
    ? await db.storePurchase.findMany({
        where: { tenantId: identity.tenantId, userId: identity.userId },
        select: { id: true, productId: true },
        orderBy: { purchasedAt: "desc" },
      })
    : []
  const productIds = purchases.map((purchase) => purchase.productId)
  const rows = await db.storeProduct.findMany({
    where: { AND: [visible, { OR: [{ enabled: true }, { id: { in: productIds } }] }] },
    orderBy: [{ code: "asc" }, { id: "asc" }],
    select: { ...productCatalogSelect, enabled: true },
  })
  const productCodes = new Map(rows.map((row) => [row.id, row.code]))
  const deliveries = new Map<string, { baseAssetUrls?: string[]; proAssetUrls?: string[] }>()
  if (identity && purchases.length > 0) {
    const productByPurchase = new Map(purchases.map(({ id, productId }) => [id, productId]))
    const assets = await db.asset.findMany({
      where: {
        tenantId: identity.tenantId,
        userId: identity.userId,
        OR: [
          { storageKey: { startsWith: "store/system/" } },
          { storageKey: { startsWith: `tenants/${identity.tenantId}/store/` } },
        ],
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, meta: true },
    })
    for (const asset of assets) {
      const meta = asset.meta
      if (!meta || typeof meta !== "object" || Array.isArray(meta)) continue
      if (typeof meta.purchaseId !== "string" || (meta.tier !== "base" && meta.tier !== "pro")) continue
      const productId = productByPurchase.get(meta.purchaseId)
      if (!productId) continue
      const delivery = deliveries.get(productId) ?? {}
      const key = meta.tier === "base" ? "baseAssetUrls" : "proAssetUrls"
      const urls = delivery[key] ??= []
      urls.push(`/api/assets/${asset.id}/download?preview=1`)
      deliveries.set(productId, delivery)
    }
  }
  return {
    products: rows.filter((row) => row.enabled),
    purchases: purchases.flatMap(({ productId }) => {
      const productCode = productCodes.get(productId)
      return productCode === undefined ? [] : [{ productId, productCode }]
    }),
    deliveries,
  }
}

export function listStoreRecords(identity: StoreIdentity | null) {
  return withTenant(identity?.tenantId ?? PUBLIC_TENANT_ID, (db) => listStoreRecordsInTx(db, identity))
}

interface StoreOffer {
  basePoints: number
  proPoints: number
  tenantId: string | null
  assetUrls: unknown
}

type PreparedStoreOffer = { points: number; storageKeys: string[] }

export function purchaseStoreProduct(input: StoreIdentity & {
  productId: string
  categoryId: string
  tier: "base" | "pro"
  prepareOffer: (product: StoreOffer) => Promise<PreparedStoreOffer>
}) {
  return withTenant(input.tenantId, async (db) => {
    const product = await db.storeProduct.findFirst({
      where: {
        ...visibleStoreProducts(input),
        id: input.productId,
        categoryId: input.categoryId,
        enabled: true,
      },
      select: { code: true, basePoints: true, proPoints: true, tenantId: true, assetUrls: true },
    })
    if (!product) throw new Error("NOT_FOUND")

    // 与生成任务共用账户行锁。并发购买在检查已购记录和可用积分前串行。
    const [account] = await db.$queryRaw<{ balance: bigint; frozen: bigint }[]>`
      SELECT balance, frozen FROM credit_accounts WHERE tenant_id = ${input.tenantId}::uuid FOR UPDATE
    `
    const purchaseKey = { tenantId: input.tenantId, userId: input.userId, productId: input.productId }
    const existing = await db.storePurchase.findUnique({
      where: { tenantId_userId_productId: purchaseKey },
      select: { id: true },
    })
    if (existing) throw new Error("STORE_ALREADY_PURCHASED")

    const { points, storageKeys } = await input.prepareOffer(product)
    const cost = BigInt(points)
    if (!account || account.balance - account.frozen < cost) throw new Error("INSUFFICIENT_POINTS")

    const purchase = await db.storePurchase.create({
      data: { ...purchaseKey, pointsPaid: points },
      select: { id: true },
    })
    const ledger = {
      tenantId: input.tenantId,
      userId: input.userId,
      kind: "consume",
      refType: "store_purchase",
      refId: purchase.id,
    }
    await db.creditAccount.update({
      where: { tenantId: input.tenantId },
      data: { frozen: account.frozen + cost },
    })
    await db.creditLedger.create({
      data: {
        ...ledger,
        delta: 0n,
        balanceAfter: account.balance,
        idemKey: `store:reserve:${purchase.id}`,
        memo: "reserve",
      },
    })

    await db.asset.createMany({
      data: storageKeys.map((storageKey) => {
        const id = randomUUID()
        return {
          id,
          tenantId: input.tenantId,
          userId: input.userId,
          folder: `/store/${input.categoryId}`,
          storageKey,
          meta: {
            url: `/api/assets/${id}/download?preview=1`,
            mimeType: "image/webp",
            source: "store",
            productId: input.productId,
            purchaseId: purchase.id,
            tier: input.tier,
          },
        }
      }),
    })

    // 数字素材的购买、归档与结算共用事务。任何写入失败都会撤销本次预扣。
    const balance = account.balance - cost
    await db.creditAccount.update({
      where: { tenantId: input.tenantId },
      data: { balance, frozen: account.frozen },
    })
    await db.creditLedger.create({
      data: {
        ...ledger,
        delta: -cost,
        balanceAfter: balance,
        idemKey: `store:consume:${purchase.id}`,
        memo: "settle",
      },
    })

    return {
      purchase: { productCode: product.code },
      records: await listStoreRecordsInTx(db, input),
    }
  })
}
