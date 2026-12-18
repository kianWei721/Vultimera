import { NextRequest } from "next/server"
import { z } from "zod"
import { isRecoveryContact } from "@moto/domain"
import {
  AppError, AUTH_MESSAGE, PASSWORD_MIN_LENGTH, RECOVERY_COOLDOWN, RECOVERY_GRANT_TTL, RECOVERY_MESSAGE,
} from "@moto/shared"
import { assertSameOrigin, fail, ok } from "../../../../lib/api-response"
import { sendVerificationCode, verifyRecoveryCode, resetVerifiedPassword } from "../../../../lib/verification-code"
import { extractClientIp } from "../../../../lib/rate-limit"

const contact = z.string().trim().refine(isRecoveryContact, RECOVERY_MESSAGE.invalidContact)
const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("send"), contact,
    captchaId: z.string().trim().min(1).max(96), captchaCode: z.string().trim().min(1).max(96),
  }).strict(),
  z.object({ action: z.literal("verify"), contact, code: z.string().regex(/^\d{6}$/) }).strict(),
  z.object({
    action: z.literal("reset"), contact,
    password: z.string().min(PASSWORD_MIN_LENGTH, AUTH_MESSAGE.passwordTooShort).max(128, RECOVERY_MESSAGE.tooLong),
  }).strict(),
])
const headers = { "Cache-Control": "no-store" }
const cookie = "moto_password_recovery"
const options = {
  httpOnly: true, sameSite: "strict" as const, secure: process.env.NODE_ENV === "production",
  path: "/api/auth/password-recovery",
}

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    if (req.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") {
      return fail("INVALID_PARAM", undefined, { headers })
    }
    const parsed = schema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      return fail("INVALID_PARAM", issue?.path[0] === "contact" ? RECOVERY_MESSAGE.invalidContact : undefined, { headers })
    }
    const data = parsed.data
    const ip = extractClientIp(req)
    if (data.action === "send") {
      await sendVerificationCode("recovery", data, ip)
      return ok({ accepted: true, retryAfter: RECOVERY_COOLDOWN }, { headers })
    }
    if (data.action === "verify") {
      const token = await verifyRecoveryCode(data.contact, data.code, ip)
      const res = ok({ verified: true }, { headers })
      res.cookies.set(cookie, token, { ...options, maxAge: RECOVERY_GRANT_TTL })
      return res
    }
    await resetVerifiedPassword(data.contact, data.password, req.cookies.get(cookie)?.value ?? "", ip)
    const res = ok({ success: true }, { headers })
    res.cookies.set(cookie, "", { ...options, maxAge: 0 })
    return res
  } catch (err) {
    if (err instanceof AppError) return fail(err.code, err.detail, { headers })
    // 不记录含邮箱、手机号、口令或供应商请求的异常对象。
    console.error("[password-recovery] request failed")
    return fail("INTERNAL", RECOVERY_MESSAGE.failed, { headers })
  }
}
