import type { NextRequest } from "next/server"
import { z } from "zod"
import { isVerificationContact } from "@moto/domain"
import { AppError, AUTH_MESSAGE, AUTH_UI_COPY, RECOVERY_COOLDOWN, RECOVERY_MESSAGE } from "@moto/shared"
import { assertSameOrigin, fail, ok } from "../../../../lib/api-response"
import { assertAuthNotLocked, extractClientIp } from "../../../../lib/rate-limit"
import { sendVerificationCode } from "../../../../lib/verification-code"

const schema = z.object({
  contact: z.string().trim().refine(isVerificationContact),
  captchaId: z.string().trim().min(1).max(96),
  captchaCode: z.string().trim().min(1).max(96),
}).strict()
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
      return fail("INVALID_PARAM", field === "contact" ? AUTH_MESSAGE.contactInvalid : AUTH_UI_COPY.humanVerifyRequired, { headers })
    }
    const ip = extractClientIp(req)
    await assertAuthNotLocked(ip, parsed.data.contact)
    const nonce = await sendVerificationCode("register", parsed.data, ip)
    return ok({ accepted: true, captchaId: "reg_" + nonce, retryAfter: RECOVERY_COOLDOWN }, { headers })
  } catch (err) {
    if (err instanceof AppError) return fail(err.code, err.detail, { headers })
    console.error("[register-code] request failed")
    return fail("INTERNAL", RECOVERY_MESSAGE.failed, { headers })
  }
}
