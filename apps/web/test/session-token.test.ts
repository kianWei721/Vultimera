import { describe, expect, it } from "vitest"
import { issueToken, readToken } from "../lib/session-token"
import { looksLikeSessionCookie, sessionCookieOptions, verifySessionCookieEdge } from "../lib/session-cookie"
import { hashPassword, verifyPassword } from "@moto/db"

const SECRET = "test-session-secret-at-least-16-chars"

describe("session-token & session-cookie", () => {
  it("签发并验签一致，且 Edge WebCrypto 与服务端 HMAC 互通", async () => {
    const { cookieValue, tokenHash } = issueToken(SECRET)
    expect(looksLikeSessionCookie(cookieValue)).toBe(true)
    expect(tokenHash).toMatch(/^[a-f0-9]{64}$/)

    const parsed = readToken(cookieValue, SECRET)
    expect(parsed).toEqual({ tokenHash })

    await expect(verifySessionCookieEdge(cookieValue, SECRET)).resolves.toBe(true)
  })

  it("篡改 token、篡改签名、换密钥或畸形值一律拒签", async () => {
    const { cookieValue } = issueToken(SECRET)
    const [token = "", sig = ""] = cookieValue.split(".")
    const flip = (s: string) => (s[0] === "A" ? "B" : "A") + s.slice(1)

    const badSamples = [
      `${flip(token)}.${sig}`,
      `${token}.${flip(sig)}`,
      "not-a-valid-cookie",
      "",
      `${token}.`,
    ]

    for (const bad of badSamples) {
      expect(readToken(bad, SECRET)).toBeNull()
      await expect(verifySessionCookieEdge(bad, SECRET)).resolves.toBe(false)
    }

    expect(readToken(cookieValue, "another-secret-that-is-also-long")).toBeNull()
    await expect(verifySessionCookieEdge(cookieValue, "another-secret-that-is-also-long")).resolves.toBe(false)
    await expect(verifySessionCookieEdge(cookieValue, "short")).resolves.toBe(false)
  })

  it("cookie 选项强制 httpOnly + sameSite=lax + 生产环境 secure", () => {
    const prev = process.env.NODE_ENV
    try {
      ;(process.env as Record<string, string | undefined>).NODE_ENV = "production"
      expect(sessionCookieOptions()).toMatchObject({ httpOnly: true, sameSite: "lax", secure: true, path: "/" })

      ;(process.env as Record<string, string | undefined>).NODE_ENV = "development"
      expect(sessionCookieOptions()).toMatchObject({ httpOnly: true, sameSite: "lax", secure: false, path: "/" })
    } finally {
      ;(process.env as Record<string, string | undefined>).NODE_ENV = prev
    }
  })
})

describe("argon2id password hashing", () => {
  it("输出标准 argon2id PHC 串并校验通过，错密码与 bcrypt 串拒绝", async () => {
    const hash = await hashPassword("Moto#2026!")
    expect(hash.startsWith("$argon2id$v=19$")).toBe(true)
    await expect(verifyPassword("Moto#2026!", hash)).resolves.toBe(true)
    await expect(verifyPassword("wrong-password", hash)).resolves.toBe(false)
    await expect(verifyPassword("Moto#2026!", "$2b$10$abcdefghijklmnopqrstuv1234567890123456789012345678901")).resolves.toBe(false)
    await expect(verifyPassword("Moto#2026!", "plaintext")).resolves.toBe(false)
  })
})
