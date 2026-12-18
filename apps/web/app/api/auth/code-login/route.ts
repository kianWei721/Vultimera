import { NextRequest } from "next/server"
import { z } from "zod"
import { isVerificationContact } from "@moto/domain"
import { AppError, CLIENT_KINDS, RECOVERY_COOLDOWN, RECOVERY_MESSAGE } from "@moto/shared"
import { assertSameOrigin, fail, ok } from "../../../../lib/api-response"
import { assertAuthNotLocked, clearContactFailure, extractClientIp, recordAuthFailure } from "../../../../lib/rate-limit"
import { authenticateWithCode, SESSION_COOKIE, sessionCookieOptions } from "../../../../lib/session"
import { sendVerificationCode } from "../../../../lib/verification-code"

const contact = z.string().trim().refine(isVerificationContact)
const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("send"), contact,
    captchaId: z.string().trim().min(1).max(96), captchaCode: z.string().trim().min(1).max(96),
  }).strict(),
  z.object({
    action: z.literal("login"), contact, code: z.string().regex(/^\d{6}$/),
    clientKind: z.enum(CLIENT_KINDS).default("desktop"),
  }).strict(),
])
const headers = { "Cache-Control": "no-store" }

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req)
    if (req.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") {
      return fail("INVALID_PARAM", undefined, { headers })
    }
    const parsed = schema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0]
      const message = field === "contact" ? RECOVERY_MESSAGE.invalidContact
        : field === "code" ? RECOVERY_MESSAGE.codeRequired : undefined
      return fail("INVALID_PARAM", message, { headers })
    }
    const data = parsed.data
    const ip = extractClientIp(req)
    await assertAuthNotLocked(ip, data.contact)
    if (data.action === "send") {
      await sendVerificationCode("login", data, ip)
      return ok({ accepted: true, retryAfter: RECOVERY_COOLDOWN }, { headers })
    }
    try {
      const result = await authenticateWithCode(data, ip)
      await clearContactFailure(data.contact)
      const res = ok({ user: result.user, pointsBalance: result.user.pointsBalance }, { headers })
      res.cookies.set(SESSION_COOKIE, result.cookieValue, sessionCookieOptions())
      return res
    } catch (err) {
      if ((err instanceof AppError && err.code === "INVALID_PARAM") ||
          (err instanceof Error && err.message === "INVALID_CREDENTIALS")) {
        await recordAuthFailure(ip, data.contact)
        return fail("INVALID_PARAM", RECOVERY_MESSAGE.invalidCode, { headers })
      }
      throw err
    }
  } catch (err) {
    if (err instanceof AppError) return fail(err.code, err.detail, { headers })
    console.error("[code-login] request failed")
    return fail("INTERNAL", RECOVERY_MESSAGE.failed, { headers })
  }
}
