import "./load-env"
/**
 * 应用 RLS / 触发器 / 视图（0002_rls.sql）。
 *
 * 不能简单按 `;` 切分：文件里有 `DO $$ ... $$` 这种美元引用块，内部含分号。
 * 这里用一个跟踪器：只在「不在字符串 / 不在行注释 / 不在 $tag$ 块」时才把 `;` 当分隔符。
 *
 * 用法：pnpm db:rls    （幂等，可重复执行）
 */
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { PrismaClient } from "@prisma/client"

const prisma = new PrismaClient()

/** 按 SQL 语义切分语句，正确处理 '' 字符串、-- 行注释、$tag$ 块 */
function splitStatements(sql: string): string[] {
  const out: string[] = []
  let buf = ""
  let i = 0
  let inSingle = false
  let inLineComment = false
  let dollarTag: string | null = null

  while (i < sql.length) {
    const c = sql[i]!
    const next = sql[i + 1]

    if (inLineComment) {
      buf += c
      if (c === "\n") inLineComment = false
      i++
      continue
    }

    if (dollarTag) {
      if (c === "$" && sql.startsWith(dollarTag, i)) {
        buf += dollarTag
        i += dollarTag.length
        dollarTag = null
        continue
      }
      buf += c
      i++
      continue
    }

    if (inSingle) {
      buf += c
      if (c === "'" && next === "'") {       // 转义的单引号
        buf += next
        i += 2
        continue
      }
      if (c === "'") inSingle = false
      i++
      continue
    }

    if (c === "-" && next === "-") {
      inLineComment = true
      buf += c
      i++
      continue
    }

    if (c === "'") {
      inSingle = true
      buf += c
      i++
      continue
    }

    if (c === "$") {
      const m = /^\$[A-Za-z_]*\$/.exec(sql.slice(i))
      if (m) {
        dollarTag = m[0]
        buf += dollarTag
        i += dollarTag.length
        continue
      }
    }

    if (c === ";") {
      const stmt = buf.trim()
      if (stmt) out.push(stmt)
      buf = ""
      i++
      continue
    }

    buf += c
    i++
  }

  const tail = buf.trim()
  if (tail) out.push(tail)
  return out
}

async function main() {
  const sqlDir = join(process.cwd(), "migrations/sql")
  const files = readdirSync(sqlDir)
    .filter((f) => f.endsWith(".sql"))
    .sort()

  let totalOk = 0
  for (const fname of files) {
    const file = join(sqlDir, fname)
    const sql = readFileSync(file, "utf8")
    const statements = splitStatements(sql)
    console.log(`[rls] ${statements.length} 条语句 ← ${fname}`)

    let ok = 0
    for (const stmt of statements) {
      const head = stmt.replace(/\s+/g, " ").slice(0, 62)
      try {
        await prisma.$executeRawUnsafe(stmt)
        ok++
      } catch (e) {
        const msg = (e as Error).message
        if (msg.includes("already exists")) {
          console.log(`  ~ 跳过（已存在）: ${head}`)
          continue
        }
        console.error(`  ✗ 失败: ${head}\n    ${msg.split("\n")[0]}`)
        throw e
      }
    }
    totalOk += ok
  }
  console.log(`[rls] 完成（${files.length} 个文件），成功执行 ${totalOk} 条`)
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
