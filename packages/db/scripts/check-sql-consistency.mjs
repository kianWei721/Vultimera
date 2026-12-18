/**
 * SQL 一致性静态检查（不需要数据库）
 *
 * 背景：T01 需要在真实 PG 上跑 migrate + rls，但本机 Docker 守护进程不可用。
 * 这个脚本把「会连库才会炸」的错误提前抓出来：
 *   1) 0002_rls.sql 里引用的每张表，是否都在 prisma migration 里建了
 *   2) 每张 RLS 表是否真的有 tenant_id 列（没有就会 100% 报错）
 *   3) 触发器 / 视图引用的列是否都存在
 *   4) 每个 CREATE POLICY / CREATE TRIGGER 是否有对应的 DROP IF EXISTS（幂等）
 *
 * 用法：node packages/db/scripts/check-sql-consistency.mjs
 * 退出码：0 全通过；1 有问题
 */
import { readFileSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"

const HERE = dirname(fileURLToPath(import.meta.url))
const DB = join(HERE, "..")
const MIG = join(DB, "prisma/migrations/20261124000000_init/migration.sql")
const RLS = join(DB, "migrations/sql/0002_rls.sql")

const mig = readFileSync(MIG, "utf8")
const rls = readFileSync(RLS, "utf8")

let pass = 0, fail = 0
const log = (ok, msg, detail = "") => {
  if (ok) { pass++; console.log(`  ✓ ${msg}`) }
  else { fail++; console.log(`  ✗ ${msg}${detail ? `\n      ${detail}` : ""}`) }
}

// ---------- 解析 migration.sql 的建表语句 ----------
const tables = new Map() // name -> Set(columns)
const tableRe = /CREATE TABLE "(\w+)" \(([\s\S]*?)\n\);/g
let m
while ((m = tableRe.exec(mig))) {
  const [, name, body] = m
  const cols = new Set()
  for (const line of body.split("\n")) {
    const cm = line.match(/^\s*"(\w+)"\s+/)
    if (cm) cols.add(cm[1])
  }
  tables.set(name, cols)
}

// ---------- 解析 0002 的 RLS 表清单 ----------
const arrMatch = rls.match(/tbls text\[\] := ARRAY\[([\s\S]*?)\];/)
const rlsTables = arrMatch
  ? [...arrMatch[1].matchAll(/'(\w+)'/g)].map((x) => x[1])
  : []
const extraRls = [...rls.matchAll(/ALTER TABLE (\w+) ENABLE ROW LEVEL SECURITY/g)].map((x) => x[1])
const allRlsTables = [...new Set([...rlsTables, ...extraRls])]

console.log("\n[1] 表存在性")
console.log(`  migration 建了 ${tables.size} 张表；0002 要加 RLS 的 ${allRlsTables.length} 张`)
log(tables.size >= 19, `建表数量 ≥19（实际 ${tables.size}）`)
for (const t of allRlsTables) {
  log(tables.has(t), `表 ${t} 存在`, tables.has(t) ? "" : `migration.sql 里没有 ${t}`)
}

console.log("\n[2] RLS 表必须有 tenant_id")
for (const t of allRlsTables) {
  if (!tables.has(t)) continue
  log(tables.get(t).has("tenant_id"), `${t}.tenant_id 存在`)
}

console.log("\n[3] 触发器 / 视图引用的列")
const colChecks = [
  ["credit_accounts", ["balance", "frozen", "updated_at", "tenant_id"]],
  ["credit_ledger", ["tenant_id", "balance_after"]],
  ["distributors", ["id", "user_id"]],
  ["distributor_bindings", ["tenant_id", "distributor_id", "buyer_user_id"]],
  ["commission_orders", ["tenant_id", "distributor_id", "created_at", "level", "base_points", "commission_pts", "status"]],
  ["generation_costs", ["tenant_id", "created_at", "provider_id", "model_id", "images", "cost_cny", "sell_points", "latency_ms"]],
]
for (const [t, cols] of colChecks) {
  if (!tables.has(t)) { log(false, `${t} 不存在`); continue }
  const have = tables.get(t)
  const missing = cols.filter((c) => !have.has(c))
  log(missing.length === 0, `${t} 列齐全`, missing.length ? `缺 ${missing.join(", ")}` : "")
}

console.log("\n[4] 幂等性（DROP / OR REPLACE 前置）")
const policies = [...rls.matchAll(/CREATE POLICY (\w+) ON (\w+)/g)]
const drops = new Set([...rls.matchAll(/DROP POLICY IF EXISTS (\w+) ON (\w+)/g)].map((x) => `${x[1]}@${x[2]}`))
for (const [, pname, tname] of policies) {
  // 循环里的 policy 名是 tenant_isolation，DROP 也在循环里
  const ok = drops.has(`${pname}@${tname}`) || /DROP POLICY IF EXISTS tenant_isolation ON %I/.test(rls)
  log(ok, `policy ${pname} on ${tname} 有 DROP IF EXISTS`)
}
const triggers = [...rls.matchAll(/CREATE TRIGGER (\w+) /g)].map((x) => x[1])
const trgDrops = new Set([...rls.matchAll(/DROP TRIGGER IF EXISTS (\w+) ON/g)].map((x) => x[1]))
for (const t of triggers) log(trgDrops.has(t), `trigger ${t} 有 DROP IF EXISTS`)

const views = [...rls.matchAll(/CREATE (?:OR REPLACE )?VIEW (\w+)/g)]
for (const [, v] of views) {
  const hasReplace = new RegExp(`CREATE OR REPLACE VIEW ${v}`).test(rls)
  log(hasReplace, `view ${v} 用 OR REPLACE`)
}

console.log("\n[5] 角色创建幂等")
log(/IF NOT EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = 'app_rw'\)/.test(rls),
  "app_rw 用 IF NOT EXISTS 保护")

console.log(`\n${"─".repeat(56)}`)
console.log(`通过 ${pass}　失败 ${fail}`)
if (fail > 0) {
  console.log("\n⚠️  有检查未通过，不要在有 DB 的环境直接跑 migrate+rls")
}
process.exit(fail === 0 ? 0 : 1)
