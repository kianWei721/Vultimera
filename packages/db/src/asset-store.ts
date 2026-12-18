/**
 * 资产库数据库读写、个人素材分类与容量自动清理事务（T11）。
 *
 * 铁律 ③：assets 开启强制 RLS，所有读写必须经 withTenant(tenantId, ...)。
 * 容量策略（PRD §4.4）：每个账号仅保留最近 N 张生成图片（taskId != null），超出自动清理最早。
 */
import { Prisma, type PrismaClient } from "@prisma/client"
import { withTenant } from "./client"

export interface AssetRowRecord {
  id: string
  taskId: string | null
  folder: string
  storageKey: string
  width: number | null
  height: number | null
  bytes: bigint | null
  favorite: boolean
  meta: unknown
  createdAt: Date
}

const ASSET_SELECT = {
  id: true,
  taskId: true,
  folder: true,
  storageKey: true,
  width: true,
  height: true,
  bytes: true,
  favorite: true,
  meta: true,
  createdAt: true,
} satisfies Prisma.AssetSelect

export function resolveDbMaxGeneratedAssets(): number {
  const raw = Number(process.env.MAX_USER_GENERATED_ASSETS)
  if (Number.isInteger(raw) && raw > 0 && raw <= 10_000) return raw
  return 200
}

type TenantTxClient = Omit<
  PrismaClient,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends"
>

/** 在已有 withTenant 事务内执行容量清理：保留最新 maxGenerated 张生成图，删除最早超出项 */
export async function pruneExcessGeneratedAssetsInTx(
  db: TenantTxClient,
  userId: string,
  maxGenerated = resolveDbMaxGeneratedAssets(),
): Promise<{ purgedIds: string[] }> {
  if (!Number.isInteger(maxGenerated) || maxGenerated <= 0) return { purgedIds: [] }

  const excess = await db.asset.findMany({
    where: { userId, taskId: { not: null } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: maxGenerated,
    select: { id: true },
  })
  if (excess.length === 0) return { purgedIds: [] }

  const purgedIds = excess.map((e) => e.id)
  await db.asset.deleteMany({
    where: { id: { in: purgedIds }, userId },
  })
  return { purgedIds }
}

/** 独立触发某用户的生成图容量清理（供运维或测试调用） */
export async function enforceGeneratedAssetCapacity(
  tenantId: string,
  userId: string,
  maxGenerated = resolveDbMaxGeneratedAssets(),
): Promise<{ purgedIds: string[]; remainingGenerated: number }> {
  return withTenant(tenantId, async (db) => {
    const { purgedIds } = await pruneExcessGeneratedAssetsInTx(db, userId, maxGenerated)
    const remainingGenerated = await db.asset.count({
      where: { userId, taskId: { not: null } },
    })
    return { purgedIds, remainingGenerated }
  })
}

/** 查询当前用户全部资产列表及已存生成图计数 */
export async function listUserAssets(
  tenantId: string,
  userId: string,
  limit = 500,
  includeStoreAssets = false,
): Promise<{ assets: AssetRowRecord[]; generatedCount: number }> {
  return withTenant(tenantId, async (db) => {
    const [assets, generatedCount, storeAssets] = await Promise.all([
      db.asset.findMany({
        where: { tenantId, userId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit,
        select: ASSET_SELECT,
      }),
      db.asset.count({ where: { tenantId, userId, taskId: { not: null } } }),
      includeStoreAssets
        ? db.asset.findMany({
            where: { tenantId, userId, folder: { startsWith: "/store/" } },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            select: ASSET_SELECT,
          })
        : [],
    ])
    const recentIds = new Set(assets.map(({ id }) => id))
    return { assets: [...assets, ...storeAssets.filter(({ id }) => !recentIds.has(id))], generatedCount }
  })
}

/** 查询单条资产（跨租户或非本人返回 null → 上层严格返 404） */
export async function getUserAssetDetail(
  tenantId: string,
  userId: string,
  assetId: string,
): Promise<AssetRowRecord | null> {
  return withTenant(tenantId, (db) =>
    db.asset.findFirst({
      where: { id: assetId, tenantId, userId },
      select: ASSET_SELECT,
    }),
  )
}

/** 更新资产收藏态或目录 */
export async function updateUserAsset(
  tenantId: string,
  userId: string,
  assetId: string,
  patch: { favorite?: boolean; folder?: string },
): Promise<AssetRowRecord | null> {
  return withTenant(tenantId, async (db) => {
    const existing = await db.asset.findFirst({
      where: { id: assetId, userId },
      select: { id: true },
    })
    if (!existing) return null

    return db.asset.update({
      where: { id: existing.id },
      data: {
        ...(patch.favorite !== undefined ? { favorite: patch.favorite } : {}),
        ...(patch.folder !== undefined ? { folder: patch.folder } : {}),
      },
      select: ASSET_SELECT,
    })
  })
}

/** 删除资产（返回 storageKey 供上层按需清理本地文件） */
export async function deleteUserAsset(
  tenantId: string,
  userId: string,
  assetId: string,
): Promise<{ deleted: true; storageKey: string } | { deleted: false }> {
  return withTenant(tenantId, async (db) => {
    const existing = await db.asset.findFirst({
      where: { id: assetId, userId },
      select: { id: true, storageKey: true },
    })
    if (!existing) return { deleted: false as const }

    await db.asset.delete({ where: { id: existing.id } })
    return { deleted: true as const, storageKey: existing.storageKey }
  })
}

/** 列出用户个人参考素材（portrait / outfit / scene） */
export async function listPersonalReferenceAssets(
  tenantId: string,
  userId: string,
  limit = 200,
): Promise<AssetRowRecord[]> {
  return withTenant(tenantId, (db) =>
    db.asset.findMany({
      where: {
        userId,
        OR: [{ folder: { startsWith: "/personal/" } }, { folder: "/uploads", taskId: null }],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit,
      select: ASSET_SELECT,
    }),
  )
}

/** 新增或归类个人参考素材（支持已有上传 assetId 归类或直接 URL 登记） */
export async function addPersonalReferenceAsset(input: {
  tenantId: string
  userId: string
  category: "portrait" | "outfit" | "scene"
  assetId?: string
  url?: string
}): Promise<AssetRowRecord | null> {
  const targetFolder = `/personal/${input.category}`
  return withTenant(input.tenantId, async (db) => {
    if (input.assetId) {
      const existing = await db.asset.findFirst({
        where: { id: input.assetId, userId: input.userId },
        select: { id: true, meta: true },
      })
      if (!existing) return null
      const prevMeta =
        typeof existing.meta === "object" && existing.meta !== null && !Array.isArray(existing.meta)
          ? (existing.meta as Record<string, unknown>)
          : {}
      return db.asset.update({
        where: { id: existing.id },
        data: {
          folder: targetFolder,
          meta: { ...prevMeta, category: input.category, source: "personal" } as Prisma.InputJsonValue,
        },
        select: ASSET_SELECT,
      })
    }

    if (!input.url) return null
    return db.asset.create({
      data: {
        tenantId: input.tenantId,
        userId: input.userId,
        taskId: null,
        folder: targetFolder,
        storageKey: input.url,
        meta: {
          url: input.url,
          category: input.category,
          source: "personal",
        } as Prisma.InputJsonValue,
      },
      select: ASSET_SELECT,
    })
  })
}
