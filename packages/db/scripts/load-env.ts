/**
 * 极简 .env 加载器（不引新依赖）。
 * Prisma CLI 会自己读 .env，但 Prisma **Client** 在 tsx 脚本里不会 —— 必须手动加载。
 * 查找顺序：cwd/.env → ../../.env（仓库根）→ ../../../.env
 */
import { existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"

const candidates = [
  join(process.cwd(), ".env"),
  resolve(process.cwd(), "../../.env"),
  resolve(process.cwd(), "../../../.env"),
]

let loaded = ""
for (const file of candidates) {
  if (!existsSync(file)) continue
  for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith("#")) continue
    const eq = line.indexOf("=")
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, "")
    if (process.env[key] === undefined) process.env[key] = val
  }
  loaded = file
  break
}

if (!loaded) {
  console.warn("[env] 未找到 .env，依赖环境变量已注入")
} else if (!process.env.DATABASE_URL) {
  throw new Error(`[env] 已加载 ${loaded} 但没有 DATABASE_URL`)
}
