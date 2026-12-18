import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import {
  ArkProvider,
  HunyuanProvider,
  ProviderRouter,
  type GenRequest,
} from "../src/providers"

const REQ: GenRequest = {
  prompt: "医美自然棚拍写实人像",
  refImages: ["https://cdn.test/ref1.webp"],
  ratio: "3:4",
  size: "2K",
  count: 1,
}

function drain(req: IncomingMessage): Promise<void> {
  return new Promise((resolve) => {
    req.resume()
    req.on("end", () => resolve())
  })
}

describe("T21 线路路由 + 5s 内降级 + 熔断健康回调", () => {
  let serverUrl = ""
  let arkMode: "401" | "503" = "401"
  let server: ReturnType<typeof createServer>

  beforeAll(async () => {
    server = createServer(async (req, res: ServerResponse) => {
      await drain(req)
      if (req.url === "/ark/images/generations") {
        if (arkMode === "401") {
          res.writeHead(401, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ error: "invalid_api_key" }))
          return
        }
        res.writeHead(503, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ error: "service_unavailable" }))
        return
      }
      if (req.url === "/hunyuan/images/generations") {
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            id: "hy-fallback-1",
            data: [{ url: "https://cdn.test/hunyuan/fallback.webp" }],
          }),
        )
        return
      }
      res.writeHead(404)
      res.end()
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

  it("拔掉一路（改错 key 返 401）→ 5s 内自动切下一路成功", async () => {
    arkMode = "401"
    const ark = new ArkProvider(`${serverUrl}/ark`, "bad-key")
    const hunyuan = new HunyuanProvider(`${serverUrl}/hunyuan`, "good-key")
    const healthEvents: Array<{ id: string; healthy: boolean }> = []

    const router = new ProviderRouter(
      { ark, hunyuan },
      {
        onHealthChange: (id, healthy) => healthEvents.push({ id, healthy }),
      },
    )

    const t0 = Date.now()
    const res = await router.run(REQ, { prefer: ["ark", "hunyuan"] })
    const elapsedMs = Date.now() - t0

    expect(res.provider).toBe("hunyuan")
    expect(res.urls).toEqual(["https://cdn.test/hunyuan/fallback.webp"])
    expect(res.costCny).toBe(0.22)
    expect(elapsedMs).toBeLessThan(5_000)
    expect(healthEvents).toContainEqual({ id: "hunyuan", healthy: true })
  })

  it("主路 503 连续失败 3 次触发 60s 熔断并在 5s 内自动降级至备用线路", async () => {
    arkMode = "503"
    const ark = new ArkProvider(`${serverUrl}/ark`, "key")
    const hunyuan = new HunyuanProvider(`${serverUrl}/hunyuan`, "good-key")
    const healthEvents: Array<{ id: string; healthy: boolean }> = []

    const router = new ProviderRouter(
      { ark, hunyuan },
      {
        backoffBaseMs: 100,
        onHealthChange: (id, healthy) => healthEvents.push({ id, healthy }),
      },
    )

    const t0 = Date.now()
    const res = await router.run(REQ, { prefer: ["ark", "hunyuan"] })
    const elapsedMs = Date.now() - t0

    expect(res.provider).toBe("hunyuan")
    expect(elapsedMs).toBeLessThan(5_000)
    expect(router.healthReport().ark?.healthy).toBe(false)
    expect(healthEvents).toContainEqual({ id: "ark", healthy: false })
    expect(healthEvents).toContainEqual({ id: "hunyuan", healthy: true })
  })
})
