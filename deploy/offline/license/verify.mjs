#!/usr/bin/env node
/**
 * 私有化离线 License 验签 CLI（T27，零网络请求，可与 Go 静态二进制互换使用）。
 *
 * 用法：
 *   node deploy/offline/license/verify.mjs --file license.lic --pubkey public.pem [--machine-id XXX] [--now 2027-12-01T00:00:00Z]
 *   node deploy/offline/license/verify.mjs --print-machine-id
 */
import { createHash, createVerify } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { cpus, hostname, networkInterfaces } from "node:os"

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--print-machine-id") out.printMachineId = true
    else if (a.startsWith("--") && i + 1 < argv.length) {
      out[a.slice(2)] = argv[++i]
    }
  }
  return out
}

function computeMachineId() {
  if (process.env.MOTO_MACHINE_ID_OVERRIDE) return process.env.MOTO_MACHINE_ID_OVERRIDE.trim().toUpperCase()
  const cpu = cpus()[0]?.model?.trim() || "unknown-cpu"
  let board = process.env.MOTO_BOARD_SERIAL?.trim() || ""
  if (!board) {
    for (const p of ["/sys/class/dmi/id/board_serial", "/sys/class/dmi/id/product_uuid", "/etc/machine-id"]) {
      if (existsSync(p)) {
        try {
          const v = readFileSync(p, "utf8").trim()
          if (v) { board = v; break }
        } catch {}
      }
    }
  }
  if (!board) board = hostname()
  const macs = new Set()
  for (const entries of Object.values(networkInterfaces())) {
    if (!entries) continue
    for (const info of entries) {
      if (info.internal) continue
      const m = info.mac?.toLowerCase().trim()
      if (m && m !== "00:00:00:00:00:00") macs.add(m)
    }
  }
  const raw = `cpu=${cpu}|board=${board}|mac=${[...macs].sort().join(",")}`
  return createHash("sha256").update(raw, "utf8").digest("hex").slice(0, 32).toUpperCase()
}

function canonicalize(p) {
  return JSON.stringify({
    version: p.version,
    tenant_name: p.tenant_name,
    machine_id: p.machine_id,
    issued_at: p.issued_at,
    expires_at: p.expires_at,
    max_concurrency: p.max_concurrency,
    modules: [...p.modules],
  })
}

const args = parseArgs(process.argv.slice(2))
const actualMachineId = (args["machine-id"] || computeMachineId()).trim().toUpperCase()

if (args.printMachineId) {
  console.log(actualMachineId)
  process.exit(0)
}

const filePath = args.file || process.env.LICENSE_FILE
const pubKeyPath = args.pubkey
const pubKeyPem = pubKeyPath
  ? readFileSync(pubKeyPath, "utf8")
  : (process.env.LICENSE_PUBLIC_KEY || "").replace(/\\n/g, "\n")

if (!filePath || !existsSync(filePath) || !pubKeyPem.trim()) {
  console.error("LICENSE_MISSING: 缺少 --file 或 --pubkey/LICENSE_PUBLIC_KEY")
  process.exit(2)
}

let envelope
try {
  envelope = JSON.parse(readFileSync(filePath, "utf8"))
} catch {
  console.error("LICENSE_MALFORMED: 无法解析 License JSON")
  process.exit(2)
}

if (!envelope?.payload || typeof envelope.signature !== "string") {
  console.error("LICENSE_MALFORMED: 缺少 payload 或 signature")
  process.exit(2)
}

const verifier = createVerify("RSA-SHA256")
verifier.update(canonicalize(envelope.payload), "utf8")
verifier.end()
if (!verifier.verify(pubKeyPem, envelope.signature, "base64")) {
  console.error("LICENSE_INVALID_SIGNATURE: RSA 离线验签失败")
  process.exit(2)
}

if (String(envelope.payload.machine_id || "").trim().toUpperCase() !== actualMachineId) {
  console.error(`LICENSE_MISMATCH: expected=${envelope.payload.machine_id} actual=${actualMachineId}`)
  process.exit(3)
}

const now = args.now ? new Date(args.now) : new Date()
if (now.getTime() + 5 * 60 * 1000 < Date.parse(envelope.payload.issued_at)) {
  console.error(`LICENSE_CLOCK_ROLLBACK: now=${now.toISOString()} issued_at=${envelope.payload.issued_at}`)
  process.exit(4)
}
if (now.getTime() > Date.parse(envelope.payload.expires_at)) {
  console.error(`LICENSE_EXPIRED: expired_at=${envelope.payload.expires_at}`)
  process.exit(5)
}

console.log(
  JSON.stringify({
    ok: true,
    tenant_name: envelope.payload.tenant_name,
    machine_id: actualMachineId,
    expires_at: envelope.payload.expires_at,
    max_concurrency: envelope.payload.max_concurrency,
    modules: envelope.payload.modules,
  }),
)
