#!/usr/bin/env node
/**
 * 部署方离线 License 签发工具（私钥仅留在部署方本机，严禁入库或下发客户端）。
 *
 * 用法：
 *   node deploy/offline/license/issue.mjs --privkey private.pem --tenant "某医美机构" --machine-id <32HEX> --days 365 --concurrency 16 --modules generate,factory,reports --out license.lic
 */
import { createSign } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith("--") && i + 1 < argv.length) out[a.slice(2)] = argv[++i]
  }
  return out
}

const args = parseArgs(process.argv.slice(2))
if (!args.privkey || !args.tenant || !args["machine-id"] || !args.out) {
  console.error("用法: node issue.mjs --privkey <pem> --tenant <name> --machine-id <id> --out <license.lic> [--days 365] [--concurrency 8] [--modules *]")
  process.exit(1)
}

const now = new Date()
const days = Number(args.days || 365)
const expiresAt = new Date(now.getTime() + days * 24 * 3600 * 1000)
const payload = {
  version: 1,
  tenant_name: args.tenant,
  machine_id: args["machine-id"].trim().toUpperCase(),
  issued_at: now.toISOString(),
  expires_at: expiresAt.toISOString(),
  max_concurrency: Number(args.concurrency || 8),
  modules: (args.modules || "*").split(",").map((s) => s.trim()).filter(Boolean),
}

const canonical = JSON.stringify(payload)
const signer = createSign("RSA-SHA256")
signer.update(canonical, "utf8")
signer.end()
const signature = signer.sign(readFileSync(args.privkey, "utf8"), "base64")

writeFileSync(args.out, JSON.stringify({ payload, signature }, null, 2) + "\n", "utf8")
console.log(`已签发 License -> ${args.out} (expires_at=${payload.expires_at})`)
