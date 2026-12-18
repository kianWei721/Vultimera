/**
 * 服务端会话与密码鉴权（T02 / T03 / T05）。
 *
 * HttpOnly Cookie（随机 token + HMAC-SHA256 签名）+ PostgreSQL sessions 表（只存 token 的 sha256）：
 *   - 支持五态失效判定：missing_cookie / invalid / superseded / expired / disabled（以及 logged_out）
 *   - 多端互踢：同一用户新登录在事务内将全部旧会话标为 superseded
 *   - 密码哈希：argon2id（见 packages/db/src/password.ts，不许 bcrypt）
 */
import { cookies } from "next/headers"
import {
  AppError,
  AUTH_MESSAGE,
  TENANT_COOKIE_NAME,
  type ClientKind,
  type SessionInvalidReason,
  type SessionUser,
} from "@moto/shared"
import { evaluateSession, parseContact, sessionErrorCode, type GenerateAccessFlags } from "@moto/domain"
import {
  burnPasswordCheck,
  ensurePersonalWorkspace,
  findLoginCandidate,
  findSessionByTokenHash,
  hashPassword,
  openExclusiveSession,
  registerUserWithSession,
  resolveUserWorkspace,
  revokeSession,
  verifyPassword,
  type IdentityRow,
  type LoginCandidate,
  type UserWorkspaceContext,
} from "@moto/db"
import { SESSION_COOKIE, SESSION_MAX_AGE, sessionCookieOptions } from "./session-cookie"
import { issueToken, readToken, sessionSecret } from "./session-token"
import { verifyLoginCode, verifyRegistrationCode } from "./verification-code"

export { SESSION_COOKIE, SESSION_MAX_AGE, sessionCookieOptions }

export interface AuthenticatedSession {
  authenticated: true
  sessionId: string
  tenantId: string
  user: SessionUser
  access: GenerateAccessFlags
}

export type SessionResolution =
  | AuthenticatedSession
  | { authenticated: false; reason: SessionInvalidReason }

function toSessionUser(row: IdentityRow, workspace?: UserWorkspaceContext): SessionUser {
  return {
    id: row.id,
    email: row.email,
    phone: row.phone,
    nickname: row.nickname,
    role: row.role === "admin" ? "admin" : "user",
    tenantId: workspace?.tenantId ?? null,
    tenantRole: workspace?.tenantRole ?? null,
    pointsBalance: workspace?.availablePoints ?? 0,
  }
}

function toAccessFlags(row: IdentityRow): GenerateAccessFlags {
  return {
    role: row.role,
    permanentAccess: row.permanentAccess,
    accessCardPurchased: row.accessCardPurchased,
    membershipPlanId: row.membershipPlanId,
  }
}

/** 从原始 cookie 值解析会话并按五态规则判定（可传入显式 now / preferredTenantId） */
export async function resolveSessionFromCookie(
  rawCookie: string | undefined,
  now: Date = new Date(),
  preferredTenantId?: string | null,
): Promise<SessionResolution> {
  if (!rawCookie) {
    return { authenticated: false, reason: "missing_cookie" }
  }
  const parsed = readToken(rawCookie, sessionSecret())
  if (!parsed) {
    return { authenticated: false, reason: "invalid" }
  }

  const stored = await findSessionByTokenHash(parsed.tokenHash)
  const verdict = evaluateSession(
    {
      hasCookie: true,
      record: stored
        ? {
            expiresAt: stored.expiresAt,
            revokedAt: stored.revokedAt,
            revokeReason: stored.revokeReason,
            userStatus: stored.user.status,
          }
        : null,
    },
    now,
  )

  if (!verdict.ok || !stored) {
    return { authenticated: false, reason: verdict.ok ? "invalid" : verdict.reason }
  }

  const workspace = await resolveUserWorkspace(
    stored.user.id,
    stored.user.nickname,
    preferredTenantId,
  )
  return {
    authenticated: true,
    sessionId: stored.id,
    tenantId: workspace.tenantId,
    user: toSessionUser(stored.user, workspace),
    access: toAccessFlags(stored.user),
  }
}

/** 读取当前请求的会话状态（含失效原因与活跃组织租户） */
export async function resolveSession(): Promise<SessionResolution> {
  const jar = await cookies()
  return resolveSessionFromCookie(
    jar.get(SESSION_COOKIE)?.value,
    new Date(),
    jar.get(TENANT_COOKIE_NAME)?.value ?? null,
  )
}

/** 可选登录接口使用（如 /api/bootstrap、页面预览） */
export async function getSession(): Promise<SessionUser | null> {
  const res = await resolveSession()
  return res.authenticated ? res.user : null
}

/** 受保护接口使用：失效时按五态映射抛 AppError（401 / 403），同时返回 tenantId 与权限位 */
export async function requireSession(): Promise<AuthenticatedSession> {
  const res = await resolveSession()
  if (!res.authenticated) {
    throw new AppError(sessionErrorCode(res.reason))
  }
  return res
}

/** 后台管理接口使用：校验会话且 role === "admin"，普通用户返 403「没有后台访问权限。」 */
export async function requireAdminSession(): Promise<AuthenticatedSession> {
  const session = await requireSession()
  if (session.user.role !== "admin") {
    throw new AppError("FORBIDDEN", AUTH_MESSAGE.adminForbidden)
  }
  return session
}

/** 校验邮箱/手机号 + argon2id 密码，签发新会话并踢掉同账号旧会话 */
export async function authenticateWithPassword(input: {
  contact: string
  password: string
  clientKind: ClientKind
  requireAdmin?: boolean
}): Promise<{ cookieValue: string; user: SessionUser }> {
  const candidate = await findLoginCandidate(parseContact(input.contact))
  if (!candidate || !candidate.passwordHash) {
    await burnPasswordCheck(input.password)
    throw new AppError("INVALID_CREDENTIALS")
  }

  const matched = await verifyPassword(input.password, candidate.passwordHash)
  if (!matched) {
    throw new AppError("INVALID_CREDENTIALS")
  }

  if (candidate.status !== "active") {
    throw new AppError("ACCOUNT_DISABLED")
  }

  if (input.requireAdmin && candidate.role !== "admin") {
    throw new AppError("FORBIDDEN", AUTH_MESSAGE.adminForbidden)
  }

  return createVerifiedSession(candidate, input)
}

export async function authenticateWithCode(input: {
  contact: string
  code: string
  clientKind: ClientKind
}, ip: string) {
  const candidate = await verifyLoginCode(input.contact, input.code, ip)
  return createVerifiedSession(candidate, input)
}

/** 两种登录方式都按验证时的账号、角色和密码版本，在事务中复核后签发独占会话。 */
async function createVerifiedSession(candidate: LoginCandidate, input: { contact: string; clientKind: ClientKind }) {
  if (!candidate.passwordHash) throw new AppError("INVALID_CREDENTIALS")
  const now = new Date()
  const expiresAt = new Date(now.getTime() + SESSION_MAX_AGE * 1000)
  const { cookieValue, tokenHash } = issueToken(sessionSecret())

  await openExclusiveSession({
    userId: candidate.id,
    verified: { passwordHash: candidate.passwordHash, role: candidate.role, contact: parseContact(input.contact) },
    tokenHash,
    clientKind: input.clientKind,
    expiresAt,
    now,
  })

  const workspace = await ensurePersonalWorkspace(candidate.id, candidate.nickname)
  return { cookieValue, user: toSessionUser(candidate, workspace) }
}

/** 注册新用户（argon2id 哈希）并自动登录签发会话 */
export async function registerWithPassword(input: {
  contact: string
  password: string
  nickname: string
  captchaId: string
  captchaCode: string
  clientKind: ClientKind
}, ip: string): Promise<{ cookieValue: string; user: SessionUser }> {
  await verifyRegistrationCode(input.contact, input.captchaId, input.captchaCode, ip)
  const now = new Date()
  const expiresAt = new Date(now.getTime() + SESSION_MAX_AGE * 1000)
  const passwordHash = await hashPassword(input.password)
  const { cookieValue, tokenHash } = issueToken(sessionSecret())

  const created = await registerUserWithSession({
    contact: parseContact(input.contact),
    passwordHash,
    nickname: input.nickname.trim(),
    tokenHash,
    clientKind: input.clientKind,
    expiresAt,
    now,
  })

  if (created.conflict) {
    throw new AppError("ACCOUNT_EXISTS")
  }

  const workspace = await ensurePersonalWorkspace(created.user.id, created.user.nickname)
  return { cookieValue, user: toSessionUser(created.user, workspace) }
}

/** 主动退出：将当前 cookie 对应的活跃会话标记 logged_out（已被 superseded 的保持原原因） */
export async function revokeCurrentSession(): Promise<void> {
  const jar = await cookies()
  const raw = jar.get(SESSION_COOKIE)?.value
  if (!raw) return
  const parsed = readToken(raw, sessionSecret())
  if (!parsed) return
  const stored = await findSessionByTokenHash(parsed.tokenHash)
  if (!stored) return
  await revokeSession(stored.id, "logged_out", new Date())
}
