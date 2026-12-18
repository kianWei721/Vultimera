import { beforeEach, describe, expect, it } from "vitest"
import { createCaptcha, createPowChallenge, renderCaptchaSvg, verifyCaptcha, verifyPowAndIssueToken } from "../lib/captcha"
import { assertAuthNotLocked, clearContactFailure, recordAuthFailure } from "../lib/rate-limit"
import { kvSetEx, resetMemoryStore } from "../lib/redis-store"
import { createHash } from "node:crypto"

beforeEach(() => {
  resetMemoryStore()
})

describe("SVG <path> 图形验证码", () => {
  it("所有字形均渲染为 <path> + 旋转 + 干扰线，绝不包含 <text>", () => {
    const samples = ["2345", "6789", "ABCD", "EFGH", "JKMN", "PQRS", "TUVW", "XYZ2"]
    for (const code of samples) {
      const svg = renderCaptchaSvg(code)
      expect(svg.toLowerCase()).not.toContain("<text")
      expect(svg).toContain("<path ")
      expect(svg).toContain("rotate(")
      expect(svg).toContain("<line ")
    }

    // 同一验证码两次渲染应因随机扰动产生不同 SVG（防静态路径指纹反查）
    expect(renderCaptchaSvg("ABCD")).not.toBe(renderCaptchaSvg("ABCD"))
  })

  it("createCaptcha 返回完整字段且解码后同样无 <text>", async () => {
    const ch = await createCaptcha()
    expect(ch.captchaId).toMatch(/^cap_/)
    expect(ch.svg.toLowerCase()).not.toContain("<text")
    expect(ch.imageDataUrl.startsWith("data:image/svg+xml;base64,")).toBe(true)
    const decoded = Buffer.from(ch.imageDataUrl.replace("data:image/svg+xml;base64,", ""), "base64").toString("utf8")
    expect(decoded.toLowerCase()).not.toContain("<text")
    expect(Date.parse(ch.expiresAt)).toBeGreaterThan(Date.now())
  })

  it("大小写不敏感、单次消费，错码立即销毁防爆破", async () => {
    const hash = createHash("sha256").update("7K9M").digest("hex")
    await kvSetEx("moto:captcha:cap_test_ok", hash, 300)
    await expect(verifyCaptcha("cap_test_ok", "7k9m")).resolves.toBe("ok")
    // 二次重放必须判过期
    await expect(verifyCaptcha("cap_test_ok", "7k9m")).resolves.toBe("expired")

    await kvSetEx("moto:captcha:cap_test_bad", hash, 300)
    await expect(verifyCaptcha("cap_test_bad", "AAAA")).resolves.toBe("invalid")
    // 错码后原 challenge 已消费，不能继续试
    await expect(verifyCaptcha("cap_test_bad", "7K9M")).resolves.toBe("expired")

    await expect(verifyCaptcha("cap_missing", "7K9M")).resolves.toBe("expired")
  })

  it("PoW 挑战求解后签发一次性令牌，可被 verifyCaptcha 消费且防重放", async () => {
    const ch = await createPowChallenge()
    expect(ch.captchaId).toMatch(/^pow_/)
    expect(ch.difficulty).toBeGreaterThanOrEqual(8)

    let foundNonce = ""
    for (let i = 0; i < 500000; i++) {
      const candidate = i.toString(36)
      const digest = createHash("sha256").update(`${ch.salt}:${candidate}`).digest()
      if (digest[0] === 0 && digest[1] === 0) {
        foundNonce = candidate
        break
      }
    }
    expect(foundNonce).not.toBe("")

    const issued = await verifyPowAndIssueToken(ch.captchaId, foundNonce)
    expect(issued.status).toBe("ok")
    if (issued.status !== "ok") return

    // 原 PoW 挑战已被单次消费，重放应判过期
    await expect(verifyPowAndIssueToken(ch.captchaId, foundNonce)).resolves.toEqual({ status: "expired" })

    // 签发的一次性令牌可直接通过 verifyCaptcha，二次消费判过期
    await expect(verifyCaptcha(issued.captchaId, issued.captchaCode)).resolves.toBe("ok")
    await expect(verifyCaptcha(issued.captchaId, issued.captchaCode)).resolves.toBe("expired")
  })
})

describe("认证防爆破限流（5 次/分钟，IP + 账号双维度）", () => {
  it("连续失败 5 次触发 429 RATE_LIMITED，登录成功后清除账号计数", async () => {
    for (let i = 0; i < 4; i++) {
      await recordAuthFailure("1.2.3.4", "alice@example.com")
      await expect(assertAuthNotLocked("1.2.3.4", "alice@example.com")).resolves.toBeUndefined()
    }
    await recordAuthFailure("1.2.3.4", "alice@example.com")

    await expect(assertAuthNotLocked("1.2.3.4", "other@example.com")).rejects.toMatchObject({ code: "RATE_LIMITED" })
    await expect(assertAuthNotLocked("9.9.9.9", "alice@example.com")).rejects.toMatchObject({ code: "RATE_LIMITED" })

    await clearContactFailure("alice@example.com")
    await expect(assertAuthNotLocked("9.9.9.9", "alice@example.com")).resolves.toBeUndefined()
  })
})
