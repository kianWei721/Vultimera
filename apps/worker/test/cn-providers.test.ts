import { createHmac } from "node:crypto"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import {
  ArkProvider,
  DashScopeProvider,
  HunyuanProvider,
  KlingProvider,
  loadProviders,
  signKlingJwt,
  type GenRequest,
} from "../src/providers"

const BASE_REQ: GenRequest = {
  prompt: "医美高质感写实人像棚拍",
  refImages: [],
  ratio: "3:4",
  size: "2K",
  count: 1,
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    req.on("data", (c: Buffer) => chunks.push(c))
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>)
      } catch {
        resolve({})
      }
    })
  })
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" })
  res.end(JSON.stringify(body))
}

describe("T20 国产四家 Provider（Ark / DashScope / Kling / Hunyuan）", () => {
  let serverUrl = ""
  const pollCounts = new Map<string, number>()
  let lastKlingAuth = ""
  let lastDashAsyncHeader = ""
  let server: ReturnType<typeof createServer>

  beforeAll(async () => {
    let seq = 0
    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1")
      const pathname = url.pathname

      // 1. Ark & Hunyuan (OpenAI compatible sync)
      if (req.method === "POST" && (pathname === "/ark/images/generations" || pathname === "/hunyuan/images/generations")) {
        const body = await readJsonBody(req)
        seq += 1
        const tag = pathname.startsWith("/ark") ? "ark" : "hunyuan"
        return sendJson(res, 200, {
          id: `${tag}-task-${seq}`,
          data: [{ url: `https://cdn.mock/${tag}/${seq}.webp`, model: body.model }],
        })
      }

      // 2. DashScope async submit + poll
      if (
        req.method === "POST" &&
        (pathname === "/dash/api/v1/services/aigc/text2image/image-synthesis" ||
          pathname === "/dash/api/v1/services/aigc/image2image/image-synthesis")
      ) {
        lastDashAsyncHeader = String(req.headers["x-dashscope-async"] ?? "")
        await readJsonBody(req)
        seq += 1
        const tid = `ds-${seq}`
        pollCounts.set(tid, 0)
        return sendJson(res, 200, { output: { task_id: tid, task_status: "PENDING" } })
      }
      if (req.method === "GET" && pathname.startsWith("/dash/api/v1/tasks/")) {
        const tid = pathname.split("/").pop() ?? ""
        const count = (pollCounts.get(tid) ?? 0) + 1
        pollCounts.set(tid, count)
        if (count < 2) {
          return sendJson(res, 200, { output: { task_id: tid, task_status: "RUNNING" } })
        }
        return sendJson(res, 200, {
          output: {
            task_id: tid,
            task_status: "SUCCEEDED",
            results: [{ url: `https://cdn.mock/dashscope/${tid}.webp` }],
          },
        })
      }

      // 3. Kling HS256 JWT + async submit + poll
      if (req.method === "POST" && pathname === "/kling/v1/images/generations") {
        lastKlingAuth = String(req.headers.authorization ?? "")
        await readJsonBody(req)
        seq += 1
        const tid = `kl-${seq}`
        pollCounts.set(tid, 0)
        return sendJson(res, 200, { code: 0, message: "SUCCEED", data: { task_id: tid, task_status: "submitted" } })
      }
      if (req.method === "GET" && pathname.startsWith("/kling/v1/images/generations/")) {
        const tid = pathname.split("/").pop() ?? ""
        const count = (pollCounts.get(tid) ?? 0) + 1
        pollCounts.set(tid, count)
        if (count < 2) {
          return sendJson(res, 200, { code: 0, data: { task_id: tid, task_status: "processing" } })
        }
        return sendJson(res, 200, {
          code: 0,
          data: {
            task_id: tid,
            task_status: "succeed",
            task_result: { images: [{ index: 0, url: `https://cdn.mock/kling/${tid}.webp` }] },
          },
        })
      }

      return sendJson(res, 404, { error: "not_found" })
    })

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address() as AddressInfo
        serverUrl = `http://127.0.0.1:${addr.port}`
        resolve()
      })
    })
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it("loadProviders() 自动跳过缺 key 的线路且不崩", () => {
    const onlyDash = loadProviders({
      ARK_API_KEY: "",
      DASHSCOPE_API_KEY: "dash-key-x",
      KLING_AK: "only-ak-without-sk",
      KLING_SK: "",
      HUNYUAN_API_KEY: "",
      RELAY_API_KEY: "",
    })
    expect(Object.keys(onlyDash)).toEqual(["dashscope"])

    const allFour = loadProviders({
      ARK_API_KEY: "a",
      DASHSCOPE_API_KEY: "d",
      KLING_AK: "ka",
      KLING_SK: "ks",
      HUNYUAN_API_KEY: "h",
    })
    expect(Object.keys(allFour).sort()).toEqual(["ark", "dashscope", "hunyuan", "kling"])
  })

  it("Kling HS256 JWT 签名严格符合 RFC7519 + HMAC-SHA256", () => {
    const token = signKlingJwt("ak_demo_123", "sk_secret_456", 1_760_000_000)
    const parts = token.split(".")
    expect(parts.length).toBe(3)
    const [h = "", p = "", s = ""] = parts
    const header = JSON.parse(Buffer.from(h, "base64url").toString("utf8")) as Record<string, unknown>
    const payload = JSON.parse(Buffer.from(p, "base64url").toString("utf8")) as Record<string, unknown>
    expect(header).toEqual({ alg: "HS256", typ: "JWT" })
    expect(payload).toEqual({ iss: "ak_demo_123", exp: 1_760_001_800, nbf: 1_759_999_995 })
    const expectedSig = createHmac("sha256", "sk_secret_456").update(`${h}.${p}`).digest("base64url")
    expect(s).toBe(expectedSig)
  })

  it("四家国产 Provider 均能稳定完成 20 次出图（成功率 100% ≥ 95%，含异步轮询与 JWT）", async () => {
    const ark = new ArkProvider(`${serverUrl}/ark`, "ark-key")
    const dash = new DashScopeProvider(`${serverUrl}/dash`, "dash-key", {
      pollIntervalMs: 1,
      sleep: async () => {},
    })
    const kling = new KlingProvider(`${serverUrl}/kling`, "kling-ak", "kling-sk", {
      pollIntervalMs: 1,
      sleep: async () => {},
    })
    const hunyuan = new HunyuanProvider(`${serverUrl}/hunyuan`, "hunyuan-key")

    for (const provider of [ark, dash, kling, hunyuan]) {
      let ok = 0
      for (let i = 0; i < 20; i++) {
        const req: GenRequest =
          i % 2 === 0
            ? BASE_REQ
            : { ...BASE_REQ, refImages: ["https://cdn.mock/ref/portrait.webp"] }
        const res = await provider.generate(req)
        expect(res.provider).toBe(provider.id)
        expect(res.urls.length).toBe(1)
        expect(res.costCny).toBeGreaterThan(0)
        ok += 1
      }
      expect(ok / 20).toBeGreaterThanOrEqual(0.95)
    }

    expect(lastDashAsyncHeader).toBe("enable")
    expect(lastKlingAuth.startsWith("Bearer ")).toBe(true)
    expect(lastKlingAuth.slice(7).split(".").length).toBe(3)
  })
})
