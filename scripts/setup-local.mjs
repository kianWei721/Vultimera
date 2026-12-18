import { randomBytes } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"

const root = new URL("../", import.meta.url)
const envPath = new URL(".env", root)
const dbPath = new URL("packages/db/.env", root)
if ([envPath, dbPath].some(file => existsSync(file))) {
  console.error("检测到已有 .env 或 packages/db/.env。为保留现有配置，未写入任何文件。")
  process.exit(1)
}

const password = randomBytes(24).toString("hex")
const database = "DATABASE_URL=postgresql://moto:" + password + "@127.0.0.1:55432/motoidea?schema=public"
const env = readFileSync(new URL(".env.example", root), "utf8")
  .replace(/^POSTGRES_PASSWORD=$/m, "POSTGRES_PASSWORD=" + password)
  .replace(/^DATABASE_URL=$/m, database)
  .replace(/^SESSION_SECRET=$/m, "SESSION_SECRET=" + randomBytes(32).toString("hex"))
const options = { mode: 0o600, flag: "wx" }
writeFileSync(envPath, env, options)
// Prisma CLI 在数据库包目录中运行，只给它数据库连接串。
writeFileSync(dbPath, database + "\n", options)
console.log("本地配置已生成。请勿提交 .env 和 packages/db/.env。")
