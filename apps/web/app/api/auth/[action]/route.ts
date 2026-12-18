import { NextRequest } from "next/server"
import { z } from "zod"
import { assertSameOrigin, ok, fail, handleError } from "../../../../lib/api-response"
import { AUTH_MESSAGE, AUTH_UI_COPY, CLIENT_KINDS, PASSWORD_MIN_LENGTH, RECOVERY_MESSAGE } from "@moto/shared"
import { isVerificationContact } from "@moto/domain"
import { createCaptcha, verifyCaptcha } from "../../../../lib/captcha"
import { assertAuthNotLocked, clearContactFailure, extractClientIp, recordAuthFailure } from "../../../../lib/rate-limit"
import {
  authenticateWithPassword,
  registerWithPassword,
  resolveSession,
  revokeCurrentSession,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "../../../../lib/session"

const loginSchema = z.object({
  contact: z
    .string({ required_error: AUTH_MESSAGE.contactRequired, invalid_type_error: AUTH_MESSAGE.contactRequired })
    .trim()
    .min(1, AUTH_MESSAGE.contactRequired),
  password: z
    .string({ required_error: AUTH_MESSAGE.passwordRequired, invalid_type_error: AUTH_MESSAGE.passwordRequired })
    .min(1, AUTH_MESSAGE.passwordRequired),
  captchaId: z
    .string({ required_error: AUTH_MESSAGE.captchaRequired, invalid_type_error: AUTH_MESSAGE.captchaRequired })
    .trim()
    .min(1, AUTH_MESSAGE.captchaRequired),
  captchaCode: z
    .string({ required_error: AUTH_MESSAGE.captchaRequired, invalid_type_error: AUTH_MESSAGE.captchaRequired })
    .trim()
    .min(1, AUTH_MESSAGE.captchaRequired),
  clientKind: z.enum(CLIENT_KINDS).default("desktop"),
})

const registerSchema = loginSchema.extend({
  contact: z
    .string({ required_error: AUTH_MESSAGE.contactRequired, invalid_type_error: AUTH_MESSAGE.contactRequired })
    .trim()
    .min(1, AUTH_MESSAGE.contactRequired)
    .refine(isVerificationContact, AUTH_MESSAGE.contactInvalid),
  // 此处只接受注册发码标识和收到的六位验证码，人机验证由发码入口消费。
  captchaId: z.string({ required_error: AUTH_UI_COPY.registerCodeRequired, invalid_type_error: AUTH_UI_COPY.registerCodeRequired })
    .regex(/^reg_[a-f0-9]{48}$/, AUTH_UI_COPY.registerCodeRequired),
  captchaCode: z.string({ required_error: RECOVERY_MESSAGE.codeRequired, invalid_type_error: RECOVERY_MESSAGE.codeRequired })
    .trim().regex(/^\d{6}$/, RECOVERY_MESSAGE.codeRequired),
  password: z
    .string({ required_error: AUTH_MESSAGE.passwordRequired, invalid_type_error: AUTH_MESSAGE.passwordRequired })
    .min(1, AUTH_MESSAGE.passwordRequired)
    .min(PASSWORD_MIN_LENGTH, AUTH_MESSAGE.passwordTooShort),
  nickname: z
    .string({ required_error: AUTH_MESSAGE.nicknameRequired, invalid_type_error: AUTH_MESSAGE.nicknameRequired })
    .trim()
    .min(1, AUTH_MESSAGE.nicknameRequired),
  agreement: z.object(
    { accepted: z.literal(true, { errorMap: () => ({ message: AUTH_MESSAGE.agreementRequired }) }) },
    { required_error: AUTH_MESSAGE.agreementRequired, invalid_type_error: AUTH_MESSAGE.agreementRequired },
  ),
})

const POST_ACTIONS = ["login", "register", "logout", "admin-login"] as const
const GET_ACTIONS = ["session", "captcha"] as const
type PostAction = (typeof POST_ACTIONS)[number]
type GetAction = (typeof GET_ACTIONS)[number]

export async function POST(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  try {
    const { action } = await ctx.params
    if (GET_ACTIONS.includes(action as GetAction)) {
      return fail("METHOD_NOT_ALLOWED", undefined, { headers: { Allow: "GET" } })
    }
    if (!POST_ACTIONS.includes(action as PostAction)) return fail("NOT_FOUND")

    if (action === "logout") {
      await revokeCurrentSession()
      const res = ok({ success: true })
      res.cookies.delete({ name: SESSION_COOKIE, path: "/" })
      return res
    }

    const isRegister = action === "register"
    if (isRegister) {
      assertSameOrigin(req)
      if (req.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") return fail("INVALID_PARAM")
    }
    // 参数 → 限流 → 对应用途的验证码 → 登录或注册。
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== "object") return fail("INVALID_PARAM")

    const registerParsed = isRegister ? registerSchema.safeParse(body) : null
    const loginParsed = !isRegister ? loginSchema.safeParse(body) : null
    const data = registerParsed?.success ? registerParsed.data : loginParsed?.success ? loginParsed.data : null
    if (!data) {
      const issue = registerParsed?.error?.issues[0] ?? loginParsed?.error?.issues[0]
      return fail("INVALID_PARAM", issue?.message)
    }

    const ip = extractClientIp(req)
    await assertAuthNotLocked(ip, data.contact)

    if (!isRegister) {
      const captchaResult = await verifyCaptcha(data.captchaId, data.captchaCode)
      if (captchaResult !== "ok") {
        await recordAuthFailure(ip, data.contact)
        return fail(
          "INVALID_PARAM",
          captchaResult === "expired" ? AUTH_MESSAGE.captchaExpired : AUTH_MESSAGE.captchaInvalid,
        )
      }
    }

    try {
      const result = registerParsed?.success
        ? await registerWithPassword(registerParsed.data, ip)
        : await authenticateWithPassword({
            contact: data.contact,
            password: data.password,
            clientKind: data.clientKind,
            requireAdmin: action === "admin-login",
          })

      await clearContactFailure(data.contact)
      const res = ok({ user: result.user, pointsBalance: result.user.pointsBalance })
      res.cookies.set(SESSION_COOKIE, result.cookieValue, sessionCookieOptions())
      return res
    } catch (authErr) {
      await recordAuthFailure(ip, data.contact)
      throw authErr
    }
  } catch (e) {
    return handleError(e)
  }
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  try {
    const { action } = await ctx.params
    if (POST_ACTIONS.includes(action as PostAction)) {
      return fail("METHOD_NOT_ALLOWED", undefined, { headers: { Allow: "POST" } })
    }
    if (!GET_ACTIONS.includes(action as GetAction)) return fail("NOT_FOUND")

    if (action === "captcha") {
      return ok(await createCaptcha(), { headers: { "Cache-Control": "no-store" } })
    }

    const session = await resolveSession()
    if (session.authenticated) {
      return ok({ authenticated: true }, { headers: { "Cache-Control": "no-store" } })
    }
    return ok({ authenticated: false, reason: session.reason }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return handleError(e)
  }
}
