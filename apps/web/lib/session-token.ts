/**
 * 会话 token 的签发与校验（纯 node:crypto，无框架依赖，可单测）。
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { looksLikeSessionCookie } from "./session-cookie"

export function sessionSecret(): string {
  const s = process.env.SESSION_SECRET
  if (!s || s.length < 16) throw new Error("SESSION_SECRET 未配置或过短（至少 16 位）")
  return s
}

function sign(token: string, secret: string): string {
  return createHmac("sha256", secret).update(token).digest("base64url")
}

/** 库里只存 sha256(token)，库泄露也拼不出可用 cookie */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

export function issueToken(secret: string): { cookieValue: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url")
  return { cookieValue: `${token}.${sign(token, secret)}`, tokenHash: hashToken(token) }
}

/** 形状或签名不对 → null（对应会话五态里的 invalid） */
export function readToken(cookieValue: string, secret: string): { tokenHash: string } | null {
  if (!looksLikeSessionCookie(cookieValue)) return null
  const [token = "", sig = ""] = cookieValue.split(".")
  const a = Buffer.from(sig)
  const b = Buffer.from(sign(token, secret))
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  return { tokenHash: hashToken(token) }
}
