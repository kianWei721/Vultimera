import { describe, expect, it } from "vitest"
import { evaluateSession, isValidContact, parseContact, sanitizeNextPath, sessionErrorCode } from "../src/session"

const NOW = new Date("2026-11-24T12:00:00Z")
const FUTURE = new Date("2026-12-24T12:00:00Z")
const PAST = new Date("2026-11-24T11:59:59Z")

describe("evaluateSession", () => {
  it("无 cookie → missing_cookie", () => {
    expect(evaluateSession({ hasCookie: false, record: null }, NOW)).toEqual({
      ok: false,
      reason: "missing_cookie",
    })
  })

  it("有 cookie 但签名无效或库里无记录 → invalid", () => {
    expect(evaluateSession({ hasCookie: true, record: null }, NOW)).toEqual({
      ok: false,
      reason: "invalid",
    })
  })

  it("活跃会话且未过期且账号正常 → ok", () => {
    expect(
      evaluateSession(
        { hasCookie: true, record: { expiresAt: FUTURE, revokedAt: null, revokeReason: null, userStatus: "active" } },
        NOW,
      ),
    ).toEqual({ ok: true })
  })

  it("被新登录顶替 → superseded", () => {
    expect(
      evaluateSession(
        { hasCookie: true, record: { expiresAt: FUTURE, revokedAt: PAST, revokeReason: "superseded", userStatus: "active" } },
        NOW,
      ),
    ).toEqual({ ok: false, reason: "superseded" })
  })

  it("主动退出 → logged_out", () => {
    expect(
      evaluateSession(
        { hasCookie: true, record: { expiresAt: FUTURE, revokedAt: PAST, revokeReason: "logged_out", userStatus: "active" } },
        NOW,
      ),
    ).toEqual({ ok: false, reason: "logged_out" })
  })

  it("到达或超过过期时间 → expired", () => {
    expect(
      evaluateSession(
        { hasCookie: true, record: { expiresAt: NOW, revokedAt: null, revokeReason: null, userStatus: "active" } },
        NOW,
      ),
    ).toEqual({ ok: false, reason: "expired" })
    expect(
      evaluateSession(
        { hasCookie: true, record: { expiresAt: PAST, revokedAt: null, revokeReason: null, userStatus: "active" } },
        NOW,
      ),
    ).toEqual({ ok: false, reason: "expired" })
  })

  it("账号已停用 → disabled", () => {
    expect(
      evaluateSession(
        { hasCookie: true, record: { expiresAt: FUTURE, revokedAt: null, revokeReason: null, userStatus: "disabled" } },
        NOW,
      ),
    ).toEqual({ ok: false, reason: "disabled" })
  })

  it("未知吊销原因降级为 invalid", () => {
    expect(
      evaluateSession(
        { hasCookie: true, record: { expiresAt: FUTURE, revokedAt: PAST, revokeReason: "other", userStatus: "active" } },
        NOW,
      ),
    ).toEqual({ ok: false, reason: "invalid" })
  })
})

describe("sessionErrorCode", () => {
  it("五态映射到严格错误码", () => {
    expect(sessionErrorCode("superseded")).toBe("SESSION_SUPERSEDED")
    expect(sessionErrorCode("expired")).toBe("SESSION_EXPIRED")
    expect(sessionErrorCode("disabled")).toBe("ACCOUNT_DISABLED")
    expect(sessionErrorCode("missing_cookie")).toBe("UNAUTHENTICATED")
    expect(sessionErrorCode("invalid")).toBe("UNAUTHENTICATED")
    expect(sessionErrorCode("logged_out")).toBe("UNAUTHENTICATED")
  })
})

describe("parseContact", () => {
  it("邮箱归一化为小写并去空白", () => {
    expect(parseContact("  Alice@Example.COM ")).toEqual({ email: "alice@example.com" })
  })

  it("非邮箱按手机号处理并去空白", () => {
    expect(parseContact(" 13800138000 ")).toEqual({ phone: "13800138000" })
  })
})

describe("isValidContact & sanitizeNextPath", () => {
  it("仅放行合法邮箱或 11 位大陆手机号", () => {
    expect(isValidContact("alice@example.com")).toBe(true)
    expect(isValidContact("13800138000")).toBe(true)
    expect(isValidContact("not-valid")).toBe(false)
    expect(isValidContact("12345678901")).toBe(false)
    expect(isValidContact("a@b")).toBe(false)
  })

  it("阻止外部链接与协议相对路径重定向", () => {
    expect(sanitizeNextPath("/factory")).toBe("/factory")
    expect(sanitizeNextPath("/generate?tab=1")).toBe("/generate?tab=1")
    expect(sanitizeNextPath("https://evil.example/x")).toBe("/generate")
    expect(sanitizeNextPath("//evil.example/x")).toBe("/generate")
    expect(sanitizeNextPath("/\\evil.example")).toBe("/generate")
    expect(sanitizeNextPath(null)).toBe("/generate")
  })
})
