import { createHash } from "node:crypto"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { RECOVERY_MESSAGE, SESSION_COOKIE_NAME } from "@moto/shared"
import { POST } from "../app/api/auth/code-login/route"
import { POST as recover } from "../app/api/auth/password-recovery/route"
import { kvSetEx, resetMemoryStore } from "../lib/redis-store"

const db = vi.hoisted(() => ({
  findLoginCandidate: vi.fn(), openExclusiveSession: vi.fn(), ensurePersonalWorkspace: vi.fn(),
}))
vi.mock("@moto/db", async (load) => ({ ...await load<typeof import("@moto/db")>(), ...db }))

const email = "login@example.invalid"
const phone = "13800000000"
const user = { id: "test-user", email, phone, nickname: "demo", status: "active", role: "user", passwordHash: "version-a" }
const delivery = vi.fn<typeof fetch>()
let sentCode = ""
let counter = 0

function post(body: object, handler: typeof POST | typeof recover = POST, origin = "https://test.invalid") {
  const path = handler === POST ? "code-login" : "password-recovery"
  return handler(new NextRequest("https://test.invalid/api/auth/" + path, {
    method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body),
  }))
}

async function send(contact = email, handler: typeof POST | typeof recover = POST) {
  const captchaId = "cap_login_" + ++counter
  await kvSetEx("moto:captcha:" + captchaId, createHash("sha256").update("TEST").digest("hex"), 300)
  const result = post({ action: "send", contact, captchaId, captchaCode: "TEST" }, handler)
  await vi.advanceTimersByTimeAsync(4000)
  return result
}

const login = (code = sentCode, contact = email) => post({ action: "login", contact, code, clientKind: "mobile" })

beforeEach(() => {
  resetMemoryStore()
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"] })
  vi.stubEnv("SESSION_SECRET", "test-session-secret-for-sign-in")
  vi.stubEnv("VERIFICATION_SMS_PROVIDER", "tencent")
  for (const [key, value] of Object.entries({
    RECOVERY_TENCENT_SECRET_ID: "test-client", RECOVERY_TENCENT_SECRET_KEY: "test-key", RECOVERY_SMS_APP_ID: "1234",
    RECOVERY_SMS_SIGN: "Test", RECOVERY_SMS_TEMPLATE_ID: "1234", RECOVERY_EMAIL_FROM: "sender@example.invalid",
    RECOVERY_EMAIL_TEMPLATE_ID: "1235", LOGIN_SMS_TEMPLATE_ID: "4321", LOGIN_EMAIL_TEMPLATE_ID: "4322",
  })) vi.stubEnv(key, value)
  db.findLoginCandidate.mockReset().mockResolvedValue(user)
  db.openExclusiveSession.mockReset().mockResolvedValue({ sessionId: "id" })
  db.ensurePersonalWorkspace.mockReset().mockResolvedValue({ tenantId: "t", tenantRole: "owner", availablePoints: 13 })
  sentCode = ""
  delivery.mockReset().mockImplementation(async (url, init) => {
    const body = JSON.parse(String(init?.body))
    const sms = String(url).includes("sms.")
    sentCode = sms ? body.TemplateParamSet[0] : JSON.parse(body.Template.TemplateData).code
    return Response.json({ Response: sms ? { SendStatusSet: [{ Code: "Ok" }] } : { MessageId: "test" } })
  })
  vi.stubGlobal("fetch", delivery)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("手机和邮箱验证码登录", () => {
  it.each([email, phone])("使用登录模板，原子消费后仅签发一次独占会话 %s", async (contact) => {
    const accepted = await send(" " + contact.toUpperCase() + " ")
    expect(accepted.headers.get("cache-control")).toBe("no-store")
    expect(await accepted.json()).toEqual({ accepted: true, retryAfter: 60 })
    expect(sentCode).toMatch(/^\d{6}$/)
    const [url, init] = delivery.mock.calls[0]!
    const body = JSON.parse(String(init?.body))
    expect(url).toBe("https://" + (contact === email ? "ses" : "sms") + ".tencentcloudapi.com/")
    if (contact === email) expect(body).toMatchObject({ Destination: [email], Template: { TemplateID: 4322 } })
    else expect(body).toMatchObject({ PhoneNumberSet: ["+86" + phone], TemplateId: "4321" })
    const attempts = await Promise.all([login(sentCode, contact), login(sentCode, contact)])
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 400])
    const success = attempts.find((r) => r.ok)!
    expect(success.cookies.get(SESSION_COOKIE_NAME)).toMatchObject({ httpOnly: true, path: "/" })
    expect(success.cookies.has("moto_password_recovery")).toBe(false)
    const data = await success.json()
    expect(data).toMatchObject({ user: { id: user.id, tenantId: "t" }, pointsBalance: 13 })
    expect(data.user).not.toHaveProperty("passwordHash")
    expect((await login(sentCode, contact)).status).toBe(400)
    expect(db.openExclusiveSession).toHaveBeenCalledTimes(1)
    expect(db.openExclusiveSession.mock.calls[0]![0]).toMatchObject({
      userId: user.id, clientKind: "mobile",
      verified: { passwordHash: user.passwordHash, role: "user", contact: contact === email ? { email } : { phone } },
    })
  })

  it("发码必须通过人机验证，拒绝跨站和非法参数", async () => {
    const data = { action: "send", contact: email, captchaId: "x", captchaCode: "x" }
    expect((await post(data, POST, "https://other.invalid")).status).toBe(403)
    expect((await post(data)).status).toBe(400)
    expect((await post({ ...data, contact: email + "," + email })).status).toBe(400)
    expect((await login("12345")).status).toBe(400)
    expect((await post({ action: "login", contact: email, code: "123456", requireAdmin: true })).status).toBe(400)
    expect(db.findLoginCandidate).not.toHaveBeenCalled()
    expect(delivery).not.toHaveBeenCalled()
  })

  it("没有独立登录模板时拒绝发送，不能套用找回模板", async () => {
    vi.stubEnv("LOGIN_EMAIL_TEMPLATE_ID", "")
    vi.stubEnv("LOGIN_SMS_TEMPLATE_ID", "")
    for (const contact of [email, phone]) expect((await send(contact)).status).toBe(502)
    expect(delivery).not.toHaveBeenCalled()
  })

  it("未注册、停用、平台管理及无密码账号不投递，也不暴露注册状态", async () => {
    for (const candidate of [null, { ...user, role: "admin" }, { ...user, status: "disabled" }, { ...user, passwordHash: null }]) {
      db.findLoginCandidate.mockResolvedValue(candidate)
      expect(await (await send()).json()).toEqual({ accepted: true, retryAfter: 60 })
      await vi.advanceTimersByTimeAsync(61000)
    }
    expect(delivery).not.toHaveBeenCalled()
  })

  it("找回码、登录码、不同账号无法互换，登录不打断找回凭证", async () => {
    await send(email, recover)
    const recoveryCode = sentCode
    expect((await login()).status).toBe(400)
    await send()
    expect((await login(sentCode, phone)).status).toBe(400)
    expect((await login()).status).toBe(200)
    expect((await post({ action: "verify", contact: email, code: recoveryCode }, recover)).status).toBe(200)
    await send(phone)
    expect((await post({ action: "verify", contact: phone, code: sentCode }, recover)).status).toBe(400)
  })

  it("验证码在五分钟后过期，重发受冷却限制", async () => {
    await send()
    expect((await send()).status).toBe(429)
    await vi.advanceTimersByTimeAsync(301000)
    expect((await login()).status).toBe(400)
    expect(db.openExclusiveSession).not.toHaveBeenCalled()
  })

  it("连续五次错误后即使锁定解除也不能复用旧码", async () => {
    await send()
    const wrong = sentCode === "000000" ? "111111" : "000000"
    for (let i = 0; i < 5; i++) expect((await login(wrong)).status).toBe(400)
    expect((await login()).status).toBe(429)
    await vi.advanceTimersByTimeAsync(61000)
    expect((await login()).status).toBe(400)
  })

  it("签发前复核账号资格和密码版本，处理事务内的身份变更", async () => {
    await send()
    for (const patch of [{ id: "other" }, { status: "disabled" }, { passwordHash: "new" }, { role: "admin" }]) {
      db.findLoginCandidate.mockResolvedValueOnce({ ...user, ...patch })
      expect((await login()).status).toBe(400)
    }
    expect(db.openExclusiveSession).not.toHaveBeenCalled()
    db.openExclusiveSession.mockRejectedValueOnce(new Error("INVALID_CREDENTIALS"))
    const stale = await login()
    expect(stale.cookies.has(SESSION_COOKIE_NAME)).toBe(false)
    expect((await stale.json()).error).toBe(RECOVERY_MESSAGE.invalidCode)
  })
})
