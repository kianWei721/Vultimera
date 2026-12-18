import { createHash } from "node:crypto"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AUTH_MESSAGE, RECOVERY_MESSAGE, SESSION_COOKIE_NAME } from "@moto/shared"
import { POST as requestCode } from "../app/api/auth/register-code/route"
import { POST as auth } from "../app/api/auth/[action]/route"
import { POST as login } from "../app/api/auth/code-login/route"
import { POST as recovery } from "../app/api/auth/password-recovery/route"
import { kvSetEx, resetMemoryStore } from "../lib/redis-store"

const db = vi.hoisted(() => ({
  findLoginCandidate: vi.fn(), registerUserWithSession: vi.fn(), ensurePersonalWorkspace: vi.fn(), hashPassword: vi.fn(),
}))
vi.mock("@moto/db", async (load) => ({ ...await load<typeof import("@moto/db")>(), ...db }))

const email = "signup@example.invalid"
const phone = "13800000000"
const user = { id: "registered", nickname: "demo", status: "active", role: "user", passwordHash: "version-1" }
const delivery = vi.fn<typeof fetch>()
let sentCode = ""
let sequence = 0

function request(path: string, body: object, origin = "https://test.invalid") {
  return new NextRequest("https://test.invalid/api/auth/" + path, {
    method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body),
  })
}

async function human() {
  const captchaId = "cap_test_" + ++sequence
  await kvSetEx("moto:captcha:" + captchaId, createHash("sha256").update("TEST").digest("hex"), 120)
  return { captchaId, captchaCode: "TEST" }
}

async function send(contact = email) {
  const proof = await human()
  const pending = requestCode(request("register-code", { contact, ...proof }))
  await vi.advanceTimersByTimeAsync(4000)
  return pending
}

async function issue(contact = email): Promise<string> {
  const res = await send(contact)
  expect(res.headers.get("cache-control")).toBe("no-store")
  const data = await res.json()
  expect(data).toEqual({ accepted: true, retryAfter: 60, captchaId: expect.stringMatching(/^reg_[a-f0-9]{48}$/) })
  expect(res.cookies.getAll()).toHaveLength(0)
  return data.captchaId
}

function register(captchaId: string, captchaCode = sentCode, contact = email, extra = {}, origin?: string) {
  const req = request("register", {
    nickname: "demo", password: "test-password", agreement: { accepted: true },
    contact, captchaId, captchaCode, clientKind: "mobile", ...extra,
  }, origin)
  return auth(req, { params: Promise.resolve({ action: "register" }) })
}

beforeEach(() => {
  resetMemoryStore()
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"] })
  vi.stubEnv("SESSION_SECRET", "test-session-secret-for-registration")
  vi.stubEnv("VERIFICATION_SMS_PROVIDER", "tencent")
  for (const [key, value] of Object.entries({
    RECOVERY_TENCENT_SECRET_ID: "test", RECOVERY_TENCENT_SECRET_KEY: "test", RECOVERY_SMS_APP_ID: "1234",
    RECOVERY_SMS_SIGN: "Test", RECOVERY_EMAIL_FROM: "sender@example.invalid",
    RECOVERY_SMS_TEMPLATE_ID: "1234", RECOVERY_EMAIL_TEMPLATE_ID: "1235",
    LOGIN_SMS_TEMPLATE_ID: "4321", LOGIN_EMAIL_TEMPLATE_ID: "4322",
    REGISTER_SMS_TEMPLATE_ID: "5651", REGISTER_EMAIL_TEMPLATE_ID: "5652",
  })) vi.stubEnv(key, value)
  db.findLoginCandidate.mockReset().mockResolvedValue(null)
  db.registerUserWithSession.mockReset().mockResolvedValue({ conflict: false, user })
  db.hashPassword.mockReset().mockResolvedValue("hashed")
  db.ensurePersonalWorkspace.mockReset().mockResolvedValue({ tenantId: "t", tenantRole: "tenant_owner", availablePoints: 0 })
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

describe("注册必须核验手机号或邮箱", () => {
  it.each([email, phone])("独立模板发码，核验后只注册一次并自动登录 %s", async (contact) => {
    const id = await issue(" " + contact.toUpperCase() + " ")
    expect(sentCode).toMatch(/^\d{6}$/)
    expect(db.registerUserWithSession).not.toHaveBeenCalled()
    const body = JSON.parse(String(delivery.mock.calls[0]![1]?.body))
    if (contact === email) expect(body).toMatchObject({ Destination: [email], Template: { TemplateID: 5652 } })
    else expect(body).toMatchObject({ PhoneNumberSet: ["+86" + phone], TemplateId: "5651" })
    const attempts = await Promise.all([register(id, sentCode, contact), register(id, sentCode, contact)])
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 400])
    const ok = attempts.find((r) => r.ok)!
    expect(ok.cookies.get(SESSION_COOKIE_NAME)).toMatchObject({ httpOnly: true, path: "/" })
    expect((await ok.json()).user).toMatchObject({ id: user.id, tenantId: "t" })
    expect((await register(id, sentCode, contact)).status).toBe(400)
    expect(db.registerUserWithSession).toHaveBeenCalledTimes(1)
    expect(db.registerUserWithSession.mock.calls[0]![0]).toMatchObject({
      clientKind: "mobile", passwordHash: "hashed", contact: contact === email ? { email } : { phone },
    })
  })

  it("人机验证、空码、伪造标识均不能直接建号", async () => {
    const proof = await human()
    expect((await register(proof.captchaId, proof.captchaCode)).status).toBe(400)
    expect((await register("", "")).status).toBe(400)
    expect((await register("reg_" + "a".repeat(48), "123456")).status).toBe(400)
    expect(db.hashPassword).not.toHaveBeenCalled()
    expect(db.registerUserWithSession).not.toHaveBeenCalled()
  })

  it("拒绝跨站发码和提交、无效人机证明及多收件人", async () => {
    const proof = await human()
    expect((await requestCode(request("register-code", { contact: email, ...proof }, "https://other.invalid"))).status).toBe(403)
    expect((await requestCode(request("register-code", { contact: email, ...proof, captchaCode: "bad" }))).status).toBe(400)
    expect((await send(email + "," + email)).status).toBe(400)
    expect(delivery).not.toHaveBeenCalled()
    const id = await issue()
    expect((await register(id, sentCode, email, {}, "https://other.invalid")).status).toBe(403)
    expect(db.registerUserWithSession).not.toHaveBeenCalled()
  })

  it("未接受协议、密码过短时不消耗注册码，修正后可用", async () => {
    const id = await issue()
    const rejected = await register(id, sentCode, email, { agreement: { accepted: false } })
    expect((await rejected.json()).error).toBe(AUTH_MESSAGE.agreementRequired)
    expect((await register(id, sentCode, email, { password: "x" })).status).toBe(400)
    expect(db.registerUserWithSession).not.toHaveBeenCalled()
    expect((await register(id)).status).toBe(200)
  })

  it("拒绝换账号、错码和跨用途使用", async () => {
    const id = await issue()
    expect((await register(id, sentCode, phone)).status).toBe(400)
    const wrong = sentCode === "123456" ? "234567" : "123456"
    expect((await (await register(id, wrong)).json()).error).toBe(RECOVERY_MESSAGE.invalidCode)
    expect((await login(request("code-login", { action: "login", code: sentCode, contact: email }))).status).toBe(400)
    expect((await recovery(request("password-recovery", { action: "verify", code: sentCode, contact: email }))).status).toBe(400)
    expect(db.hashPassword).not.toHaveBeenCalled()
    expect((await register(id)).status).toBe(200)
  })

  it("五次错误后即使解除锁定也必须重新发码", async () => {
    const id = await issue()
    const wrong = sentCode === "123456" ? "234567" : "123456"
    for (let i = 0; i < 5; i++) expect((await register(id, wrong)).status).toBe(400)
    expect((await register(id)).status).toBe(429)
    await vi.advanceTimersByTimeAsync(61000)
    expect((await register(id)).status).toBe(400)
    expect(db.registerUserWithSession).not.toHaveBeenCalled()
  })

  it("六十秒内禁止重发，重发后旧标识及过期凭证均失效", async () => {
    const old = await issue()
    expect((await send()).status).toBe(429)
    await vi.advanceTimersByTimeAsync(61000)
    const id = await issue()
    expect(id).not.toBe(old)
    expect((await register(old)).status).toBe(400)
    await vi.advanceTimersByTimeAsync(301000)
    expect((await register(id)).status).toBe(400)
    expect(db.registerUserWithSession).not.toHaveBeenCalled()
  })

  it("已占用的联系方式不投递也不签发有效码，返回相同结构", async () => {
    db.findLoginCandidate.mockResolvedValue(user)
    const id = await issue()
    expect(delivery).not.toHaveBeenCalled()
    expect((await register(id, "123456")).status).toBe(400)
    expect(db.registerUserWithSession).not.toHaveBeenCalled()
  })

  it("无专用模板拒绝发码，供应商失败不会激活凭证", async () => {
    vi.stubEnv("REGISTER_SMS_TEMPLATE_ID", "")
    expect((await send(phone)).status).toBe(502)
    expect(delivery).not.toHaveBeenCalled()
    delivery.mockImplementationOnce(async (_url, init) => {
      const payload = JSON.parse(String(init?.body))
      sentCode = JSON.parse(payload.Template.TemplateData).code
      return Response.json({ Response: { Error: {} } })
    })
    const id = await issue()
    expect(sentCode).toMatch(/^\d{6}$/)
    expect((await register(id, sentCode)).status).toBe(400)
    expect(db.registerUserWithSession).not.toHaveBeenCalled()
  })

  it("发码后被其他请求占用时仍由唯一约束拒绝，不签发会话", async () => {
    db.registerUserWithSession.mockResolvedValueOnce({ conflict: true })
    const res = await register(await issue())
    expect(res.status).toBe(409)
    expect(res.cookies.getAll()).toHaveLength(0)
    expect(db.ensurePersonalWorkspace).not.toHaveBeenCalled()
  })
})
