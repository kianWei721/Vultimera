/**
 * 真 Key 自检：用真实 API Key 各出 1 张图，确认线路可通、模型名对、计费字段正确。
 *
 *   pnpm --filter @moto/worker verify:providers
 *   pnpm --filter @moto/worker verify:providers -- --only ark
 *
 * 未配置的线路会跳过并提示缺哪个变量，不算失败。
 * 已配置但调用失败的线路会让脚本以非零码退出 —— 这就是"key 对不对"的判据。
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { loadProviders } from "../src/providers/index"
import { ProviderError, type GenRequest } from "../src/providers/types"

// ---- 极简 .env 加载（不引依赖；worker cwd = apps/worker）
function loadEnv() {
  for (const p of [resolve(process.cwd(), "../../.env"), resolve(process.cwd(), ".env")]) {
    if (!existsSync(p)) continue
    for (const raw of readFileSync(p, "utf8").split(/\r?\n/)) {
      const line = raw.trim()
      if (!line || line.startsWith("#")) continue
      const i = line.indexOf("=")
      if (i <= 0) continue
      const k = line.slice(0, i).trim()
      if (process.env[k] === undefined) process.env[k] = line.slice(i + 1).trim().replace(/^["']|["']$/g, "")
    }
    return p
  }
  return null
}

const REQUIRED: Record<string, string[]> = {
  ark: ["ARK_API_KEY"],
  dashscope: ["DASHSCOPE_API_KEY"],
  kling: ["KLING_AK", "KLING_SK"],
  hunyuan: ["HUNYUAN_API_KEY"],
  relay: ["RELAY_BASE", "RELAY_API_KEY"],
}

const PROMPT =
  "24 岁亚洲女性，正面证件照风格，白墙背景，均匀柔光，浅灰卫衣，自然表情，半身构图"

async function main() {
  const envFile = loadEnv()
  const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null
  const providers = loadProviders()
  const ids = Object.keys(providers).filter((id) => !only || id === only)

  console.log(`[env] ${envFile ?? "未找到 .env（依赖已注入的环境变量）"}`)
  console.log(`[providers] 已配置：${Object.keys(providers).join(", ") || "（无）"}\n`)

  if (ids.length === 0) {
    console.log("没有可用的线路。按需在 .env 里补：\n")
    for (const [id, vars] of Object.entries(REQUIRED)) {
      console.log(`  ${id.padEnd(10)} → ${vars.join(", ")}`)
    }
    console.log("\n拿到任意一组就能出图；火山方舟（Seedream 4.0）是最短路径。")
    process.exit(2)
  }

  const req: GenRequest = {
    prompt: PROMPT,
    refImages: [],
    ratio: "3:4",
    size: "2K",
    count: 1,
    modelId: undefined,
    routeId: `verify-${Date.now()}`,
  }

  const outDir = resolve(process.cwd(), "../../.local-uploads/verify-providers")
  mkdirSync(outDir, { recursive: true })

  const rows: { id: string; ok: boolean; detail: string }[] = []
  for (const id of ids) {
    const p = providers[id]!
    process.stdout.write(`▶ ${id.padEnd(10)} ${p.kind} … `)
    const t0 = Date.now()
    try {
      const r = await p.generate(req)
      const ms = Date.now() - t0
      const host = (() => { try { return new URL(r.urls[0] ?? "").host } catch { return "-" } })()
      // 把结果 URL 记下来，方便人工看真图
      writeFileSync(join(outDir, `${id}.json`), JSON.stringify(r, null, 2), "utf8")
      console.log(`✓ ${ms}ms · model=${r.model} · ${r.urls.length} 张 · 成本≈${r.costCny} 元 · ${host}`)
      rows.push({ id, ok: true, detail: `${ms}ms ${r.model}` })
    } catch (e) {
      const err = e as Error
      const code = e instanceof ProviderError ? `${e.code}${e.retryable ? "(可重试)" : ""}` : "ERR"
      console.log(`✗ ${code}: ${err.message.slice(0, 160)}`)
      rows.push({ id, ok: false, detail: `${code}: ${err.message.slice(0, 80)}` })
    }
  }

  console.log("\n──────── 结果 ────────")
  for (const r of rows) console.log(`  ${r.ok ? "✓" : "✗"} ${r.id.padEnd(10)} ${r.detail}`)
  console.log(`\n结果明细已存：${outDir}`)

  const failed = rows.filter((r) => !r.ok)
  if (failed.length) {
    console.log(`\n有 ${failed.length} 条线路失败。常见原因：`)
    console.log("  · 403/401 → key 错、未开通该模型、AK/SK 与 base 不匹配")
    console.log("  · 404     → 模型名不对（如 ARK_MODEL 未在控制台开通 Seedream 4.0）")
    console.log("  · 429     → 余额不足或限流")
    console.log("  · ETIMEDOUT → 需要走代理（国内直连部分中转站不通）")
  }
  process.exit(failed.length ? 1 : 0)
}

main()
