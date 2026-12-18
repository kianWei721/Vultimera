#!/usr/bin/env node
/**
 * 构建期静态素材体积与配置红线检查（PRD §9 / T30）。
 *
 * 规则：
 *   1) apps/web/public 与 docs 内任何单张图片不得超过 300 KB（307,200 B）
 *   2) 禁止 >50 KB 的未压缩 PNG/JPEG/BMP 静态图
 *   3) apps/web/next.config.ts 必须开启 avif/webp 并关闭 X-Powered-By
 *   4) 若存在 apps/web/.next/static/chunks，检查单个客户端 JS chunk 不超过 350 KB
 *
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { extname, join, relative, resolve } from "node:path"

const ROOT = process.cwd()
const MAX_IMAGE_BYTES = 300 * 1024
const MAX_LEGACY_RASTER_BYTES = 50 * 1024
const MAX_CLIENT_CHUNK_BYTES = 350 * 1024

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".avif", ".gif", ".bmp", ".svg"])
const MODERN_EXTS = new Set([".webp", ".avif", ".svg"])

let passed = 0
let failed = 0

function check(name, cond, detail = "") {
  if (cond) {
    passed += 1
    console.log(`  ✓ ${name}${detail ? ` (${detail})` : ""}`)
  } else {
    failed += 1
    console.error(`  ✗ ${name}${detail ? ` (${detail})` : ""}`)
  }
}

function walkFiles(dir) {
  if (!existsSync(dir)) return []
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walkFiles(full))
    } else if (entry.isFile()) {
      out.push(full)
    }
  }
  return out
}

console.log("[1] 静态图片体量与格式红线（≤300KB，WebP/AVIF/SVG）")
const scanRoots = [
  resolve(ROOT, "apps/web/public"),
  resolve(ROOT, "docs"),
]
const images = scanRoots
  .flatMap((dir) => walkFiles(dir))
  .filter((file) => IMAGE_EXTS.has(extname(file).toLowerCase()))

const oversized = []
const legacyLarge = []
let maxImgBytes = 0

for (const file of images) {
  const bytes = statSync(file).size
  const ext = extname(file).toLowerCase()
  if (bytes > maxImgBytes) maxImgBytes = bytes
  if (bytes > MAX_IMAGE_BYTES) {
    oversized.push(`${relative(ROOT, file)} (${(bytes / 1024).toFixed(1)} KB)`)
  }
  if (!MODERN_EXTS.has(ext) && bytes > MAX_LEGACY_RASTER_BYTES) {
    legacyLarge.push(`${relative(ROOT, file)} (${(bytes / 1024).toFixed(1)} KB)`)
  }
}

check(
  "所有静态/验收图片单张 ≤ 300 KB",
  oversized.length === 0,
  `扫描 ${images.length} 张，最大 ${(maxImgBytes / 1024).toFixed(1)} KB${oversized.length ? `；超限: ${oversized.join(", ")}` : ""}`,
)
check(
  "无 >50 KB 的未转码 PNG/JPEG/BMP 静态图",
  legacyLarge.length === 0,
  legacyLarge.length ? `违规: ${legacyLarge.join(", ")}` : "0 张违规",
)

console.log("\n[2] Next.js 图片优化与安全头配置")
const nextConfigPath = resolve(ROOT, "apps/web/next.config.ts")
const nextConfigRaw = existsSync(nextConfigPath) ? readFileSync(nextConfigPath, "utf8") : ""
check(
  "next.config.ts 启用 image/avif + image/webp",
  nextConfigRaw.includes("image/avif") && nextConfigRaw.includes("image/webp"),
)
check("next.config.ts 关闭 poweredByHeader", nextConfigRaw.includes("poweredByHeader: false"))

console.log("\n[3] 客户端构建产物 Chunk 体量红线（单个 ≤ 350 KB）")
const chunksDir = resolve(ROOT, "apps/web/.next/static/chunks")
if (existsSync(chunksDir)) {
  const jsFiles = walkFiles(chunksDir).filter((f) => f.endsWith(".js"))
  let maxChunkBytes = 0
  let maxChunkName = ""
  const oversizedChunks = []
  for (const file of jsFiles) {
    const bytes = statSync(file).size
    if (bytes > maxChunkBytes) {
      maxChunkBytes = bytes
      maxChunkName = relative(chunksDir, file)
    }
    if (bytes > MAX_CLIENT_CHUNK_BYTES) {
      oversizedChunks.push(`${relative(chunksDir, file)} (${(bytes / 1024).toFixed(1)} KB)`)
    }
  }
  check(
    "客户端单 JS chunk ≤ 350 KB",
    oversizedChunks.length === 0,
    `扫描 ${jsFiles.length} 个 chunk，最大 ${maxChunkName || "-"} ${(maxChunkBytes / 1024).toFixed(1)} KB`,
  )
} else {
  console.log("  - 未检测到 apps/web/.next 构建目录，跳过 chunk 扫描（先跑 pnpm --filter @moto/web build）")
}

console.log(`\n${"─".repeat(56)}`)
console.log(`素材与构建预算检查：通过 ${passed}  失败 ${failed}`)
if (failed > 0) process.exit(1)
