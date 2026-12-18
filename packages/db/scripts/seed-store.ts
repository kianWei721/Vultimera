/**
 * 商城目录种子。公开示例初始为空，商品、封面和交付素材由部署者提供。
 * 用法：
 *   pnpm seed:store                 只补缺失的系统商品
 *   pnpm seed:store -- --overwrite  按种子重置已有系统商品
 *   pnpm seed:store -- --dry        只校验不写库
 *   pnpm seed:store -- --prune-qa   同时停用 QA-* 验收样品
 *
 * 按系统商品编号识别既有数据，缺失项使用稳定主键写入。
 */
import "./load-env"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { PrismaClient } from "@prisma/client"
import { systemStoreProductId } from "../src/store-product-id"

interface CatalogProduct {
  code: string
  categoryId: string
  basePoints: number
  proPoints: number
  assetCount: number
  title: string
  description: string
  coverImage: string
}

interface CatalogFile {
  _meta: Record<string, unknown>
  products: CatalogProduct[]
}

const CATEGORY_IDS = new Set([
  "nose", "eyes", "lifting", "neck", "chin", "forehead", "brow", "body",
])

const DRY = process.argv.includes("--dry")
const PRUNE_QA = process.argv.includes("--prune-qa")
const OVERWRITE = process.argv.includes("--overwrite")
const prisma = new PrismaClient()

function validate(rows: CatalogProduct[]) {
  const problems: string[] = []
  const codes = new Set<string>()
  for (const row of rows) {
    if (!/^[A-Z]\d{3}$/.test(row.code)) problems.push(`${row.code}: 编号格式应为 A001`)
    if (codes.has(row.code)) problems.push(`${row.code}: 编号重复`)
    codes.add(row.code)
    if (!CATEGORY_IDS.has(row.categoryId)) problems.push(`${row.code}: 未知品类 ${row.categoryId}`)
    if (!Number.isInteger(row.basePoints) || row.basePoints < 0) problems.push(`${row.code}: 价格非法`)
    if (!Number.isInteger(row.assetCount) || row.assetCount < 0) problems.push(`${row.code}: 张数非法`)
    if (!row.title.trim()) problems.push(`${row.code}: 标题为空`)
    if (!row.description.trim()) problems.push(`${row.code}: 描述为空`)
    if (!row.coverImage.startsWith("/store-covers/")) problems.push(`${row.code}: 封面应指向 /store-covers/`)
  }
  return problems
}

async function main() {
  const file = join(process.cwd(), "seed/store-catalog.json")
  if (!existsSync(file)) throw new Error(`找不到 ${file}`)
  const data = JSON.parse(readFileSync(file, "utf8")) as CatalogFile
  const rows = data.products

  const problems = validate(rows)
  if (problems.length > 0) {
    console.error("[store] 结构校验失败：")
    for (const p of problems) console.error("  ✗", p)
    process.exit(1)
  }

  const nose = rows.filter((r) => r.categoryId === "nose").length
  const eyes = rows.filter((r) => r.categoryId === "eyes").length
  const withCount = rows.filter((r) => r.assetCount > 0).length
  console.log(`[store] ${rows.length} 款（鼻 ${nose} / 眼 ${eyes}），有交付张数 ${withCount}，` +
    `合计 ${rows.reduce((n, r) => n + r.assetCount, 0)} 张${DRY ? "（dry-run）" : ""}`)

  if (DRY) {
    for (const r of rows) console.log(`  ${r.code} ${r.categoryId.padEnd(5)} ${String(r.basePoints).padStart(3)} 分 ` +
      `${String(r.assetCount).padStart(2)} 张  ${r.title}`)
    console.log(`[store] ${OVERWRITE ? "重置模式会覆盖已有系统商品" : "默认只补缺失，已有系统商品会跳过"}；dry-run 未查询数据库`)
    return
  }

  let inserted = 0
  let overwritten = 0
  let skipped = 0
  for (const row of rows) {
    const id = systemStoreProductId(row.code)
    const payload = {
      title: row.title,
      categoryId: row.categoryId,
      coverUrl: row.coverImage,
      description: row.description,
      baseAssetCount: row.assetCount,
      proAssetCount: 0,
      basePoints: row.basePoints,
      proPoints: row.proPoints,
      enabled: true,
    }
    const identity = { tenantId: null, code: row.code }
    let existing = await prisma.storeProduct.findFirst({ where: identity, select: { id: true } })
    if (!existing) {
      const created = await prisma.storeProduct.createMany({
        data: { id, ...identity, ...payload },
        skipDuplicates: true,
      })
      if (created.count === 1) {
        inserted++
        continue
      }
      // 并发灌种可能先写入了同一个稳定主键，仍须确认它属于该系统商品。
      existing = await prisma.storeProduct.findUnique({ where: { id, ...identity }, select: { id: true } })
      if (!existing) throw new Error(`[store] ${row.code} 的种子主键与另一商品冲突`)
    }
    if (!OVERWRITE) {
      skipped++
      continue
    }
    await prisma.storeProduct.update({ where: { id: existing.id, ...identity }, data: payload })
    overwritten++
  }
  console.log(`[store] 新增 ${inserted} 款，覆盖 ${overwritten} 款，跳过 ${skipped} 款`)

  if (PRUNE_QA) {
    const res = await prisma.storeProduct.updateMany({
      where: { tenantId: null, code: { startsWith: "QA-" } },
      data: { enabled: false },
    })
    console.log(`[store] 已停用 ${res.count} 条 QA-* 验收样品`)
  }

  const total = await prisma.storeProduct.count({ where: { tenantId: null, enabled: true } })
  console.log(`[store] 库内启用中系统商品：${total} 款`)
}

main()
  .catch((e) => { console.error(e); process.exit(1) })
  .finally(() => prisma.$disconnect())
