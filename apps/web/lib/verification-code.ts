import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto"
import { canUseVerificationCode, parseContact } from "@moto/domain"
import { findLoginCandidate, hashPassword, resetPasswordAndRevokeSessions, verifyPassword } from "@moto/db"
import {
  AppError, AUTH_UI_COPY, RECOVERY_ATTEMPTS, RECOVERY_CODE_TTL, RECOVERY_COOLDOWN,
  RECOVERY_GRANT_TTL, RECOVERY_MESSAGE,
} from "@moto/shared"
import { verifyCaptcha } from "./captcha"
import { kvCompareExchange, kvGet, kvIncrWindow, kvSetEx, verificationStoreConfigured } from "./redis-store"
import { sessionSecret } from "./session-token"
import { verificationSender, type CodePurpose } from "./verification-sender"

const prefix = "moto:password-recovery:"

function digest(...fields: string[]) {
  return createHmac("sha256", sessionSecret()).update(prefix + JSON.stringify(fields)).digest("hex")
}

function same(a: string, b: string) {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

function keys(purpose: CodePurpose, contact: string, ip: string) {
  if (!verificationStoreConfigured() || (process.env.SESSION_SECRET?.length ?? 0) < 16) {
    throw new AppError("UPSTREAM_ERROR", RECOVERY_MESSAGE.unavailable)
  }
  // 保留找回密码已有键，各用途独立存码，共享每小时、每日及 IP 配额。
  const addressKey = prefix + digest("contact", contact.trim().toLowerCase())
  const slot = purpose === "recovery" ? addressKey : prefix + digest(purpose, addressKey)
  return { slot, addressKey, source: digest("ip", ip) }
}

async function limit(key: string, seconds: number, max: number) {
  if (await kvIncrWindow(prefix + key, seconds) > max) throw new AppError("RATE_LIMITED")
}

function version(user: { id: string; passwordHash: string }, slot: string) {
  return digest("version", slot, user.id, user.passwordHash)
}

type Challenge = { stage: "code" | "grant"; nonce: string; version: string | null; proof: string }

export async function sendVerificationCode(
  purpose: CodePurpose, input: { contact: string; captchaId: string; captchaCode: string }, ip: string,
) {
  const address = parseContact(input.contact)
  const send = verificationSender(address, purpose)
  const { slot, source, addressKey } = keys(purpose, input.contact, ip)
  await limit("send-ip:" + source, 600, 12)
  if (await verifyCaptcha(input.captchaId, input.captchaCode) !== "ok") {
    throw new AppError("INVALID_PARAM", AUTH_UI_COPY.humanVerifyExpired)
  }
  await limit("cooldown:" + slot, RECOVERY_COOLDOWN, 1)
  await limit("hour:" + addressKey, 3600, 5)
  await limit("day:" + addressKey, 86400, 10)

  const user = await findLoginCandidate(address)
  // 注册只向尚未被占用的联系方式发码。已有账号的登录和找回仍须绑定其密码版本。
  const accountVersion = canUseVerificationCode(user) ? version(user, slot) : null
  const eligible = purpose === "register" ? user === null : accountVersion !== null
  const nonce = randomBytes(24).toString("hex")
  const code = String(randomInt(1_000_000)).padStart(6, "0")
  // 先废止旧验证码或重置凭证。只有发送成功，且期间未再次发码，才能启用新码。
  const pending = JSON.stringify({ stage: "pending", nonce })
  await kvSetEx(slot, pending, RECOVERY_CODE_TTL)
  // 不满足条件时也等待相同的发送窗口，并返回同样格式的随机标识，避免泄露账号状态。
  const [sent] = await Promise.all([
    eligible ? send(code).catch(() => false) : false,
    new Promise<void>((resolve) => setTimeout(resolve, 3600)),
  ])
  if (!sent) {
    if (eligible) console.warn("[verification] delivery unavailable", purpose, "phone" in address ? "sms" : "email")
    await kvCompareExchange(slot, pending)
    return nonce
  }
  const challenge: Challenge = {
    stage: "code", nonce, version: accountVersion, proof: digest("code", slot, nonce, code),
  }
  await kvCompareExchange(slot, pending, { value: JSON.stringify(challenge), ttl: RECOVERY_CODE_TTL })
  return nonce
}

async function matchCode(purpose: CodePurpose, contact: string, code: string, ip: string, captchaId?: string) {
  const { slot, source } = keys(purpose, contact, ip)
  await limit("verify-ip:" + source, 300, 30)
  const invalid = new AppError("INVALID_PARAM", RECOVERY_MESSAGE.invalidCode)
  const raw = await kvGet(slot)
  if (!raw) throw invalid
  const entry: Challenge = JSON.parse(raw)
  if (entry.stage !== "code") throw invalid
  if (purpose === "register" && captchaId !== "reg_" + entry.nonce) throw invalid
  const attempts = await kvIncrWindow(prefix + "attempts:" + entry.nonce, RECOVERY_CODE_TTL)
  if (attempts > RECOVERY_ATTEMPTS || !same(entry.proof, digest("code", slot, entry.nonce, code))) {
    if (attempts >= RECOVERY_ATTEMPTS) await kvCompareExchange(slot, raw)
    throw invalid
  }
  return { slot, raw, entry, invalid }
}

/** 只有本次注册发码对应的标识和验证码可用于建号。并发请求只放行一次。 */
export async function verifyRegistrationCode(contact: string, captchaId: string, code: string, ip: string) {
  const { slot, raw, entry, invalid } = await matchCode("register", contact, code, ip, captchaId)
  if (entry.version !== null || !await kvCompareExchange(slot, raw)) throw invalid
}

async function matchAccountCode(purpose: "login" | "recovery", contact: string, code: string, ip: string) {
  const { slot, raw, entry, invalid } = await matchCode(purpose, contact, code, ip)
  const user = await findLoginCandidate(parseContact(contact))
  if (!entry.version || !canUseVerificationCode(user) || !same(entry.version, version(user, slot))) throw invalid
  return { user, slot, raw, entry, invalid }
}

export async function verifyLoginCode(contact: string, code: string, ip: string) {
  const { user, slot, raw, invalid } = await matchAccountCode("login", contact, code, ip)
  // 并发请求中，只有原子删除成功的一次能进入会话签发。
  if (!await kvCompareExchange(slot, raw)) throw invalid
  return user
}

export async function verifyRecoveryCode(contact: string, code: string, ip: string): Promise<string> {
  const { slot, raw, entry, invalid } = await matchAccountCode("recovery", contact, code, ip)
  const token = randomBytes(32).toString("base64url")
  const grant: Challenge = { ...entry, stage: "grant", proof: digest("grant", slot, token) }
  if (!await kvCompareExchange(slot, raw, { value: JSON.stringify(grant), ttl: RECOVERY_GRANT_TTL })) {
    throw invalid
  }
  return token
}

export async function resetVerifiedPassword(contact: string, password: string, token: string, ip: string) {
  const { slot, source } = keys("recovery", contact, ip)
  const expired = new AppError("INVALID_PARAM", RECOVERY_MESSAGE.expired)
  if (!/^[\w-]{43}$/.test(token)) throw expired
  await limit("reset-ip:" + source, 300, 20)
  const raw = await kvGet(slot)
  if (!raw) throw expired
  const entry: Challenge = JSON.parse(raw)
  if (entry.stage !== "grant" || !same(entry.proof, digest("grant", slot, token))) throw expired
  const address = parseContact(contact)
  const user = await findLoginCandidate(address)
  if (!entry.version || !canUseVerificationCode(user) || !same(entry.version, version(user, slot))) throw expired
  if (await verifyPassword(password, user.passwordHash)) {
    throw new AppError("INVALID_PARAM", RECOVERY_MESSAGE.samePassword)
  }
  const passwordHash = await hashPassword(password)
  // 先单次消费，再以数据库中的原密码哈希作最终校验。事务失败必须重新验证。
  if (!await kvCompareExchange(slot, raw)) throw expired
  const changed = await resetPasswordAndRevokeSessions({
    userId: user.id, contact: address, previousHash: user.passwordHash, passwordHash,
  })
  if (!changed) throw expired
}
