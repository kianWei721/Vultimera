/**
 * 会话 cookie 的形状、选项与 Edge 签名校验。**不依赖 node:crypto**，middleware（Edge）与服务端共用。
 *
 * cookie 值 = `<token>.<sig>`
 *   token：32 字节随机数 base64url（43 字符），库里只存它的 sha256
 *   sig  ：HMAC-SHA256(SESSION_SECRET, token) base64url（43 字符），防伪造 / 防篡改
 */
import { SESSION_COOKIE_NAME, SESSION_TTL_SECONDS } from "@moto/shared"

export const SESSION_COOKIE = SESSION_COOKIE_NAME
export const SESSION_MAX_AGE = SESSION_TTL_SECONDS

const SHAPE = /^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/

export function looksLikeSessionCookie(raw: string | undefined): raw is string {
  return typeof raw === "string" && SHAPE.test(raw)
}

function decodeBase64Url(input: string): Uint8Array<ArrayBuffer> | null {
  try {
    const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4)
    const bin = atob(padded)
    const out = new Uint8Array(new ArrayBuffer(bin.length))
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

/**
 * Edge Runtime 兼容的 HMAC-SHA256 校验（供 middleware 拦截明显伪造/篡改的 cookie）。
 * 真正的五态判定（superseded/expired/disabled/logged_out）在服务端查 sessions 表完成。
 */
export async function verifySessionCookieEdge(raw: string | undefined, secret: string | undefined): Promise<boolean> {
  if (!secret || secret.length < 16 || !looksLikeSessionCookie(raw)) return false
  const [token, sig] = raw.split(".")
  if (!token || !sig) return false
  const sigBytes = decodeBase64Url(sig)
  if (!sigBytes) return false
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  )
  return crypto.subtle.verify("HMAC", key, sigBytes, enc.encode(token))
}

/** httpOnly + sameSite=lax + secure(生产)，见 issues/t02 注意事项 */
export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  }
}
