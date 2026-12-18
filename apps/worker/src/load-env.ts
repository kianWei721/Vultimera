/**
 * Worker 启动时加载仓库根 .env（不覆盖已注入的容器/进程环境变量）。
 */
import { existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"

const candidates = [
  join(process.cwd(), ".env"),
  resolve(process.cwd(), "../../.env"),
]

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
}
