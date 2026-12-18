import { NextRequest } from "next/server"
import { z } from "zod"
import { AUTH_MESSAGE } from "@moto/shared"
import { ok, fail, handleError } from "@/lib/api-response"
import { createCaptcha, createPowChallenge, verifyPowAndIssueToken } from "@/lib/captcha"

const powVerifySchema = z.object({
  captchaId: z.string().trim().min(1),
  nonce: z.string().trim().min(1).max(64),
})

/**
 * GET /api/captcha
 * - 默认返回纯 <path> 轮廓图形验证码（绝不使用 <text>）
 * - ?mode=pow 返回无感 SHA-256 PoW 人机挑战
 */
export async function GET(req: NextRequest) {
  try {
    const mode = req.nextUrl.searchParams.get("mode")
    if (mode === "pow") {
      const challenge = await createPowChallenge()
      return ok(challenge, { headers: { "Cache-Control": "no-store" } })
    }
    const challenge = await createCaptcha()
    return ok(challenge, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    return handleError(e)
  }
}

/** POST /api/captcha —— 校验无感 PoW 挑战并签发一次性消费令牌 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null)
    const parsed = powVerifySchema.safeParse(body)
    if (!parsed.success) {
      return fail("INVALID_PARAM", AUTH_MESSAGE.captchaInvalid)
    }

    const result = await verifyPowAndIssueToken(parsed.data.captchaId, parsed.data.nonce)
    if (result.status !== "ok") {
      return fail(
        "INVALID_PARAM",
        result.status === "expired" ? AUTH_MESSAGE.captchaExpired : AUTH_MESSAGE.captchaInvalid,
      )
    }

    return ok(
      { captchaId: result.captchaId, captchaCode: result.captchaCode },
      { headers: { "Cache-Control": "no-store" } },
    )
  } catch (e) {
    return handleError(e)
  }
}
