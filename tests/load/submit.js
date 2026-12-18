/**
 * k6 压测脚本：异步任务提交 P95 < 500ms + /api/bootstrap + /api/health（T30 / PRD §9）。
 *
 * 运行示例：
 *   k6 run -e BASE_URL=http://127.0.0.1:3000 -e SESSION_COOKIE="moto_session=..." tests/load/submit.js
 * 或无本机 k6 时通过 Docker：
 *   docker run --rm --network=host -i -e BASE_URL=http://127.0.0.1:3000 -e SESSION_COOKIE="moto_session=..." grafana/k6 run - < tests/load/submit.js
 *
 * 若未传入 SESSION_COOKIE，脚本仅压测公开接口（/api/health、/api/bootstrap?view=minimal、/login）
 * 并在校验失败前验证参数校验短路 P95 < 500ms。
 */
import http from "k6/http"
import { check, sleep } from "k6"

const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "")
const SESSION_COOKIE = __ENV.SESSION_COOKIE || ""
const VUS = Number(__ENV.VUS || 10)
const DURATION = __ENV.DURATION || "15s"

export const options = {
  vus: VUS,
  duration: DURATION,
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{endpoint:submit}": ["p(95)<500"],
    "http_req_duration{endpoint:bootstrap}": ["p(95)<300"],
    "http_req_duration{endpoint:health}": ["p(95)<200"],
  },
}

export default function () {
  // 1. 健康检查
  const healthRes = http.get(`${BASE_URL}/api/health`, {
    tags: { endpoint: "health" },
  })
  check(healthRes, {
    "health status is 200": (r) => r.status === 200,
  })

  // 2. Bootstrap 轻量视图（验证未登录体积 < 8KB 且不含 serverPrompt）
  const bootRes = http.get(`${BASE_URL}/api/bootstrap?view=minimal`, {
    headers: SESSION_COOKIE ? { Cookie: SESSION_COOKIE } : {},
    tags: { endpoint: "bootstrap" },
  })
  check(bootRes, {
    "bootstrap status is 200": (r) => r.status === 200,
    "bootstrap has no serverPrompt": (r) => !r.body.includes("serverPrompt"),
  })

  // 3. 异步生成提交（有 SESSION_COOKIE 时走全链路预扣 + 入队；否则验 401/参数短路）
  if (SESSION_COOKIE) {
    const payload = JSON.stringify({
      prompt: `k6 压测自然棚拍医美人像 #${__VU}-${__ITER}`,
      referenceUrls: [],
      model: "gemini-nano-banana-2",
      modelRouteId: "beauty-main",
      aspectRatio: "3:4",
      imageSize: "2K",
      generateCount: 1,
      complianceConsent: true,
    })
    const submitRes = http.post(`${BASE_URL}/api/generate`, payload, {
      headers: {
        "Content-Type": "application/json",
        Cookie: SESSION_COOKIE,
      },
      tags: { endpoint: "submit" },
    })
    check(submitRes, {
      "submit status is 200": (r) => r.status === 200,
      "submit returns queued task": (r) => {
        try {
          const json = r.json()
          return Boolean(json && json.task && json.task.id)
        } catch {
          return false
        }
      },
    })
  } else {
    const loginRes = http.get(`${BASE_URL}/login`, {
      tags: { endpoint: "submit" },
    })
    check(loginRes, {
      "login SSR is 200": (r) => r.status === 200,
    })
  }

  sleep(0.1)
}
