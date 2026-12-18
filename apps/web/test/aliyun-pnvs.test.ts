import { createHash } from "node:crypto"
import { EventEmitter } from "node:events"
import type { RequestOptions } from "node:https"
import { Readable } from "node:stream"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { kvSetEx, resetMemoryStore } from "../lib/redis-store"
import { verificationSender, type CodePurpose } from "../lib/verification-sender"
import {
  sendVerificationCode, verifyLoginCode, verifyRecoveryCode, verifyRegistrationCode,
} from "../lib/verification-code"

const { transport, candidate } = vi.hoisted(() => ({ transport: vi.fn(), candidate: vi.fn() }))
vi.mock("node:https", () => ({ request: transport }))
vi.mock("node:crypto", async (load) => ({
  ...await load<typeof import("node:crypto")>(),
  randomUUID: () => "3d95ec9c-6538-4e68-812b-982730fad87c",
}))
vi.mock("@moto/db", async (load) => ({ ...await load<typeof import("@moto/db")>(), findLoginCandidate: candidate }))

const phone = "13800000000"
const ip = "127.0.0.1"
const account = { id: "test-user", status: "active", role: "user", passwordHash: "version-a" }
const accepted = '{"Code":"OK","Success":true}'

function reply(body = accepted, statusCode = 200) {
  return (_options: RequestOptions, callback: (res: Readable) => void) => {
    const req = new EventEmitter()
    return Object.assign(req, {
      end() {
        callback(Object.assign(Readable.from([body]), { statusCode }))
      },
    })
  }
}

function sent() {
  const options: RequestOptions = transport.mock.calls[0]![0]
  const params = new URLSearchParams(options.path!.slice(2))
  const { code, min } = JSON.parse(params.get("TemplateParam")!) as { code: string; min: string }
  return { options, params, code, min }
}

async function issue(purpose: CodePurpose) {
  if (purpose === "register") candidate.mockResolvedValue(null)
  const captchaId = "cap_pnvs"
  await kvSetEx("moto:captcha:" + captchaId, createHash("sha256").update("TEST").digest("hex"), 300)
  const issued = sendVerificationCode(purpose, { contact: phone, captchaId, captchaCode: "TEST" }, ip)
  await vi.advanceTimersByTimeAsync(4000)
  return "reg_" + await issued
}

beforeEach(() => {
  resetMemoryStore()
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"] })
  vi.setSystemTime(new Date("2026-12-18T00:00:00Z"))
  vi.stubEnv("SESSION_SECRET", "test-session-secret-for-pnvs")
  vi.stubEnv("VERIFICATION_SMS_PROVIDER", "aliyun")
  vi.stubEnv("ALIYUN_PNVS_ACCESS_KEY_ID", "pnvs-test")
  vi.stubEnv("ALIYUN_PNVS_ACCESS_KEY_SECRET", "pnvs-test-only")
  vi.stubEnv("ALIYUN_PNVS_SIGN_NAME", "恒创联众")
  vi.stubEnv("RECOVERY_TENCENT_SECRET_ID", "")
  vi.stubGlobal("fetch", vi.fn())
  candidate.mockReset().mockResolvedValue(account)
  transport.mockReset().mockImplementation(reply())
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("阿里云号码认证短信", () => {
  it("按 ACS3 规范签名，中文签名及六位前导零保持不变", async () => {
    expect(await verificationSender({ phone }, "login")("001234")).toBe(true)
    const { options, params, code, min } = sent()
    expect(options).toMatchObject({
      hostname: "dypnsapi.aliyuncs.com", method: "POST",
      headers: { "x-acs-action": "SendSmsVerifyCode", "x-acs-version": "2017-05-25" },
    })
    expect(Object.fromEntries(params)).toMatchObject({
      AutoRetry: "0", ReturnVerifyCode: "false",
      CodeLength: "6", CountryCode: "86", PhoneNumber: phone, SignName: "恒创联众",
      TemplateCode: "100001", ValidTime: "300", Interval: "60",
    })
    expect({ code, min }).toEqual({ code: "001234", min: "5" })
    // 使用独立的 .NET SHA256/HMACSHA256 实现按固定时间和 nonce 计算。
    expect(options.headers).toMatchObject({
      authorization: "ACS3-HMAC-SHA256 Credential=pnvs-test,SignedHeaders=host;x-acs-action;x-acs-content-sha256;" +
        "x-acs-date;x-acs-signature-nonce;x-acs-version,Signature=7bf414719c773f277e23a4484864ceee88bedabe1d451f307533a29490400908",
    })
  })

  it.each(["register", "login", "recovery"] as const)("%s 使用正确模板并按用途单次核验", async (purpose) => {
    const id = await issue(purpose)
    const { params, code } = sent()
    expect(params.get("TemplateCode")).toBe(purpose === "recovery" ? "100003" : "100001")
    expect(code).toMatch(/^\d{6}$/)
    if (purpose !== "login") await expect(verifyLoginCode(phone, code, ip)).rejects.toMatchObject({ code: "INVALID_PARAM" })
    if (purpose !== "recovery") await expect(verifyRecoveryCode(phone, code, ip)).rejects.toMatchObject({ code: "INVALID_PARAM" })
    const use = () => purpose === "register" ? verifyRegistrationCode(phone, id, code, ip)
      : purpose === "login" ? verifyLoginCode(phone, code, ip) : verifyRecoveryCode(phone, code, ip)
    await use()
    await expect(use()).rejects.toMatchObject({ code: "INVALID_PARAM" })
    expect(transport).toHaveBeenCalledTimes(1)
    expect(fetch).not.toHaveBeenCalled()
  })

  it("有效期届满后拒绝登录", async () => {
    await issue("login")
    await vi.advanceTimersByTimeAsync(301000)
    await expect(verifyLoginCode(phone, sent().code, ip)).rejects.toMatchObject({ code: "INVALID_PARAM" })
  })

  it.each([
    ["VERIFICATION_SMS_PROVIDER", "typo"], ["ALIYUN_PNVS_ACCESS_KEY_ID", ""],
    ["ALIYUN_PNVS_ACCESS_KEY_SECRET", ""], ["ALIYUN_PNVS_SIGN_NAME", "  "],
  ])("配置 %s 不完整时在查号前拒绝发送", async (key, value) => {
    vi.stubEnv(key, value)
    await expect(sendVerificationCode("login", { contact: phone, captchaId: "", captchaCode: "" }, ip))
      .rejects.toMatchObject({ code: "UPSTREAM_ERROR" })
    expect(candidate).not.toHaveBeenCalled()
    expect(transport).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    [200, '{"Code":"LIMIT","Success":true}'], [200, '{"Code":"OK","Success":false}'],
    [200, "bad json"], [302, accepted], [502, accepted],
  ] as const)("供应商拒绝或异常 %i %s 不激活验证码，也不切换供应商", async (status, body) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    transport.mockImplementationOnce(reply(body, status))
    const id = await issue("register")
    await expect(verifyRegistrationCode(phone, id, sent().code, ip)).rejects.toMatchObject({ code: "INVALID_PARAM" })
    expect(warn.mock.calls).toEqual([["[verification] delivery unavailable", "register", "sms"]])
    expect(transport).toHaveBeenCalledTimes(1)
    expect(fetch).not.toHaveBeenCalled()
  })

  it("连接中断时不重发、不记录含查询串的错误、不激活登录码", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    transport.mockImplementationOnce((options: RequestOptions) => {
      const req = new EventEmitter()
      return Object.assign(req, {
        end() { req.emit("error", new Error("ECONNRESET " + options.path)) },
      })
    })
    await issue("login")
    await expect(verifyLoginCode(phone, sent().code, ip)).rejects.toMatchObject({ code: "INVALID_PARAM" })
    expect(warn.mock.calls).toEqual([["[verification] delivery unavailable", "login", "sms"]])
    expect(transport).toHaveBeenCalledTimes(1)
    expect(fetch).not.toHaveBeenCalled()
  })

  it("限定 3.5 秒超时，超时中断和超大响应均视作失败", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout")
    transport.mockImplementationOnce((options: RequestOptions) => {
      const req = new EventEmitter()
      return Object.assign(req, {
        end() { options.signal?.addEventListener("abort", () => req.emit("error", new Error("timeout"))) },
      })
    })
    const controller = new AbortController()
    timeout.mockReturnValueOnce(controller.signal)
    const send = verificationSender({ phone }, "login")
    const pending = send("001234")
    expect(timeout).toHaveBeenCalledWith(3500)
    controller.abort()
    expect(await pending).toBe(false)
    transport.mockImplementationOnce(reply(accepted.padEnd(65537)))
    expect(await send("001234")).toBe(false)
    expect(transport).toHaveBeenCalledTimes(2)
  })

  it("短信走阿里云时，邮件仍独立使用腾讯云 SES", async () => {
    vi.stubEnv("ALIYUN_PNVS_ACCESS_KEY_ID", "")
    vi.stubEnv("RECOVERY_TENCENT_SECRET_ID", "test")
    vi.stubEnv("RECOVERY_TENCENT_SECRET_KEY", "test")
    vi.stubEnv("RECOVERY_EMAIL_FROM", "sender@example.invalid")
    vi.stubEnv("LOGIN_EMAIL_TEMPLATE_ID", "4322")
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ Response: { MessageId: "test" } }))
    expect(await verificationSender({ email: "test@example.invalid" }, "login")("123456")).toBe(true)
    expect(fetch).toHaveBeenCalledWith("https://ses.tencentcloudapi.com/", expect.anything())
    expect(transport).not.toHaveBeenCalled()
  })
})
