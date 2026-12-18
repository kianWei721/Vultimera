import { createHash } from "node:crypto"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { hashPassword, verifyPassword } from "@moto/db"
import { RECOVERY_MESSAGE } from "@moto/shared"
import { POST } from "../app/api/auth/password-recovery/route"
import { kvSetEx, resetMemoryStore } from "../lib/redis-store"

const db = vi.hoisted(() => ({ findLoginCandidate: vi.fn(), resetPasswordAndRevokeSessions: vi.fn() }))
vi.mock("@moto/db", async (load) => ({ ...await load<typeof import("@moto/db")>(), ...db }))

const mail = "demo@example.invalid"
const phone = "13800000000"
const user = { id: "test-user", status: "active", role: "user", passwordHash: "old-test-version" }
const delivery = vi.fn<typeof fetch>()
const cookie = "moto_password_recovery"
let sentCode = ""
let counter = 0

function post(data: object, grant = "", origin = "https://test.invalid") {
  return POST(new NextRequest("https://test.invalid/api/auth/password-recovery", {
    method: "POST", headers: { "content-type": "application/json", origin, cookie: cookie + "=" + grant },
    body: JSON.stringify(data),
  }))
}

async function send(contact = mail) {
  const captchaId = "cap_test_" + ++counter
  await kvSetEx("moto:captcha:" + captchaId, createHash("sha256").update("TEST").digest("hex"), 300)
  const response = post({ action: "send", contact, captchaId, captchaCode: "TEST" })
  await vi.advanceTimersByTimeAsync(4000)
  return response
}

const verify = (code: string, contact = mail) => post({ action: "verify", contact, code })
const reset = (grant: string, contact = mail, password = "new-test-password") =>
  post({ action: "reset", contact, password }, grant)

beforeEach(() => {
  resetMemoryStore()
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"] })
  vi.stubEnv("SESSION_SECRET", "test-session-secret-for-recovery")
  vi.stubEnv("VERIFICATION_SMS_PROVIDER", undefined)
  for (const [key, value] of Object.entries({
    TENCENT_SECRET_ID: "test-client", TENCENT_SECRET_KEY: "test-key", SMS_APP_ID: "1234",
    SMS_SIGN: "Test", SMS_TEMPLATE_ID: "1234", EMAIL_FROM: "sender@example.invalid", EMAIL_TEMPLATE_ID: "1235",
  })) vi.stubEnv("RECOVERY_" + key, value)
  db.findLoginCandidate.mockReset().mockResolvedValue(user)
  db.resetPasswordAndRevokeSessions.mockReset().mockResolvedValue(true)
  sentCode = ""
  delivery.mockReset().mockImplementation(async (url, init) => {
    const payload = JSON.parse(String(init?.body))
    const sms = String(url).includes("sms.")
    sentCode = sms ? payload.TemplateParamSet[0] : JSON.parse(payload.Template.TemplateData).code
    return Response.json({ Response: sms ? { SendStatusSet: [{ Code: "Ok" }] } : { MessageId: "test" } })
  })
  vi.stubGlobal("fetch", delivery)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("手机与邮箱密码找回", () => {
  it.each([mail, phone])("按通道发送，校验和改密凭证均为单次有效 %s", async (contact) => {
    const accepted = await send(contact.toUpperCase())
    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toEqual({ accepted: true, retryAfter: 60 })
    expect(sentCode).toMatch(/^\d{6}$/)
    const [url, init] = delivery.mock.calls[0]!
    expect(url).toBe("https://" + (contact === mail ? "ses" : "sms") + ".tencentcloudapi.com/")
    const body = JSON.parse(String(init?.body))
    expect(body.PhoneNumberSet ?? body.Destination).toEqual([contact === mail ? mail : "+86" + phone])
    expect(new Headers(init?.headers).get("authorization")).toMatch(/^TC3-HMAC-SHA256 .*Signature=[a-f0-9]{64}$/)
    const attempts = await Promise.all([verify(sentCode, contact), verify(sentCode, contact)])
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 400])
    const passed = attempts.find((r) => r.ok)!
    expect(await passed.json()).toEqual({ verified: true })
    const grant = passed.cookies.get(cookie)!
    expect(grant).toMatchObject({ httpOnly: true, sameSite: "strict", path: "/api/auth/password-recovery", maxAge: 300 })
    expect((await reset(grant.value, contact === mail ? phone : mail)).status).toBe(400)
    const results = await Promise.all([reset(grant.value, contact), reset(grant.value, contact)])
    expect(results.map((r) => r.status).sort()).toEqual([200, 400])
    expect(db.resetPasswordAndRevokeSessions).toHaveBeenCalledTimes(1)
    const change = db.resetPasswordAndRevokeSessions.mock.calls[0]![0]
    expect(change).toMatchObject({ userId: user.id, previousHash: user.passwordHash })
    expect(await verifyPassword("new-test-password", change.passwordHash)).toBe(true)
  })

  it("拒绝跨来源、无证明、附带多收件人、跳过验证和过短密码", async () => {
    expect((await post({}, "", "https://other.invalid")).status).toBe(403)
    expect((await post({ action: "send", contact: mail, captchaId: "expired", captchaCode: "x" })).status).toBe(400)
    expect((await send("a,b@example.invalid")).status).toBe(400)
    expect((await reset("")).status).toBe(400)
    expect((await reset("x".repeat(43), mail, "abc")).status).toBe(400)
    expect(delivery).not.toHaveBeenCalled()
    expect(db.resetPasswordAndRevokeSessions).not.toHaveBeenCalled()
  })

  it.each([null, { ...user, status: "disabled" }, { ...user, role: "admin" }, { ...user, passwordHash: null }])(
    "不暴露不可找回账号的存在性，不会向其发码", async (candidate) => {
      db.findLoginCandidate.mockResolvedValue(candidate)
      expect(await (await send()).json()).toEqual({ accepted: true, retryAfter: 60 })
      expect(delivery).not.toHaveBeenCalled()
      expect((await verify("000000")).status).toBe(400)
    },
  )

  it("换码冷却，连续错误五次销毁旧码，新码过期不可再用", async () => {
    await send()
    expect((await send()).status).toBe(429)
    const wrong = sentCode === "000000" ? "000001" : "000000"
    for (let i = 0; i < 5; i++) expect((await verify(wrong)).status).toBe(400)
    expect((await verify(sentCode)).status).toBe(400)
    await vi.advanceTimersByTimeAsync(60_000)
    await send()
    await vi.advanceTimersByTimeAsync(301_000)
    expect((await verify(sentCode)).status).toBe(400)
  })

  it("重新发送、账号换绑、改密及超时均使原凭证失效", async () => {
    await send()
    const first = (await verify(sentCode)).cookies.get(cookie)!.value
    await vi.advanceTimersByTimeAsync(60_000)
    await send()
    expect((await reset(first)).status).toBe(400)
    db.findLoginCandidate.mockResolvedValueOnce({ ...user, id: "new-owner" })
    expect((await verify(sentCode)).status).toBe(400)
    const grant = (await verify(sentCode)).cookies.get(cookie)!.value
    db.findLoginCandidate.mockResolvedValueOnce({ ...user, passwordHash: "new-version" })
    expect((await reset(grant)).status).toBe(400)
    await vi.advanceTimersByTimeAsync(301_000)
    expect((await reset(grant)).status).toBe(400)
    expect(db.resetPasswordAndRevokeSessions).not.toHaveBeenCalled()
  })

  it("密码相同可修正，数据库版本冲突后不能重放", async () => {
    db.findLoginCandidate.mockResolvedValue({ ...user, passwordHash: await hashPassword("original-password") })
    await send()
    const grant = (await verify(sentCode)).cookies.get(cookie)!.value
    expect((await (await reset(grant, mail, "original-password")).json()).error).toBe(RECOVERY_MESSAGE.samePassword)
    db.resetPasswordAndRevokeSessions.mockResolvedValueOnce(false)
    expect((await reset(grant)).status).toBe(400)
    expect((await reset(grant)).status).toBe(400)
    expect(db.resetPasswordAndRevokeSessions).toHaveBeenCalledTimes(1)
  })

  it("缺配置拒绝发码，通道拒绝时不会启用验证码", async () => {
    vi.stubEnv("RECOVERY_SMS_SIGN", "")
    expect((await send(phone)).status).toBe(502)
    expect(db.findLoginCandidate).not.toHaveBeenCalled()
    delivery.mockImplementationOnce(async (_, init) => {
      sentCode = JSON.parse(JSON.parse(String(init?.body)).Template.TemplateData).code
      return Response.json({ Response: { Error: { Code: "Rejected" } } })
    })
    expect((await send()).status).toBe(200)
    expect((await verify(sentCode)).status).toBe(400)
  })
})
