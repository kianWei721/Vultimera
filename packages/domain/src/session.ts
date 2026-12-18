/**
 * 会话判定（纯函数，T02）。
 *
 * 数据库里查出来的会话行 + 用户状态 → 「是否有效 / 为什么失效」。
 * 判定顺序（先命中先返回）：
 *   1. 没有 cookie                    → missing_cookie
 *   2. cookie 格式/签名不对、库里查不到 → invalid
 *   3. 会话已被吊销                    → superseded（被新登录踢掉）/ logged_out（主动退出）
 *   4. 会话过期                        → expired
 *   5. 账号被停用                      → disabled
 */
import type { ErrorCode, SessionInvalidReason } from "@moto/shared"

export interface SessionRecord {
  expiresAt: Date
  revokedAt: Date | null
  revokeReason: string | null
  userStatus: string
}

export type SessionVerdict =
  | { ok: true }
  | { ok: false; reason: SessionInvalidReason }

export function evaluateSession(
  input: { hasCookie: boolean; record: SessionRecord | null },
  now: Date,
): SessionVerdict {
  if (!input.hasCookie) return { ok: false, reason: "missing_cookie" }
  const rec = input.record
  if (!rec) return { ok: false, reason: "invalid" }
  if (rec.revokedAt) {
    if (rec.revokeReason === "superseded") return { ok: false, reason: "superseded" }
    if (rec.revokeReason === "logged_out") return { ok: false, reason: "logged_out" }
    return { ok: false, reason: "invalid" }
  }
  if (rec.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: "expired" }
  if (rec.userStatus !== "active") return { ok: false, reason: "disabled" }
  return { ok: true }
}

/** 受保护接口拿到失效会话时应抛的错误码（都已在 errors.ts 里有文案） */
export function sessionErrorCode(reason: SessionInvalidReason): ErrorCode {
  switch (reason) {
    case "superseded":
      return "SESSION_SUPERSEDED"
    case "expired":
      return "SESSION_EXPIRED"
    case "disabled":
      return "ACCOUNT_DISABLED"
    default:
      return "UNAUTHENTICATED"
  }
}

/** 登录账号：含 @ 视为邮箱（小写归一），否则视为手机号 */
export function parseContact(contact: string): { email: string } | { phone: string } {
  const v = contact.trim()
  return v.includes("@") ? { email: v.toLowerCase() } : { phone: v }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const CN_PHONE_RE = /^1[3-9]\d{9}$/

/** 校验是否为合法邮箱或中国大陆手机号 */
export function isValidContact(contact: string): boolean {
  const v = contact.trim()
  return EMAIL_RE.test(v) || CN_PHONE_RE.test(v)
}

/** 登录与找回只接受单个邮箱或大陆手机号，禁止邮件地址列表及显示名。 */
export function isVerificationContact(contact: string): boolean {
  const value = contact.trim()
  return value.length <= 254 && isValidContact(value) && !/[<>,;:"\\\x00-\x1f\x7f]/.test(value)
}

/** 普通用户验证码不适用于平台管理员、已停用或尚未设置密码的账号。 */
export function canUseVerificationCode<T extends { status: string; role: string; passwordHash: string | null }>(
  user: T | null,
): user is T & { passwordHash: string } {
  return user?.status === "active" && user.role === "user" && !!user.passwordHash
}

export const isRecoveryContact = isVerificationContact
export const canRecoverPassword = canUseVerificationCode

/** 防止开放重定向：仅允许站内相对路径（以单斜杠开头且非 //） */
export function sanitizeNextPath(next: string | null | undefined, fallback = "/generate"): string {
  if (!next) return fallback
  const trimmed = next.trim()
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return fallback
  }
  return trimmed
}
