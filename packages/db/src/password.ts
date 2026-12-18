/**
 * 密码哈希：argon2id。
 *
 * 实现：@node-rs/argon2（Rust 实现 + 各平台预编译二进制）
 *   —— 之前用 Node 内置 crypto.argon2，那是 Node >= 24.7 才有的 API，
 *      在 Node 20/22 上直接抛错，导致登录注册 500。原生包没有这个版本门槛。
 *
 * 存储格式为标准 PHC 字符串，与 argon2 / argon2-cffi / Node 内置实现互通：
 *   $argon2id$v=19$m=19456,t=2,p=1$<salt b64>$<hash b64>
 * 参数取 OWASP 推荐下限：19 MiB / 2 轮 / 并行 1 / 32 字节输出。
 */
import { randomBytes, timingSafeEqual } from "node:crypto"
import { hash as argon2Hash, verify as argon2Verify } from "@node-rs/argon2"
import type { Algorithm } from "@node-rs/argon2"

// Algorithm 在 @node-rs/argon2 里是 ambient const enum，isolatedModules 下不能当值用，
// 因此用等价的数字常量（argon2id = 2）并只在类型层引用 Algorithm。
const ARGON2ID = 2 as Algorithm

const PARAMS = {
  algorithm: ARGON2ID,
  memoryCost: 19456, // 19 MiB
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
} as const

const SALT_BYTES = 16

export async function hashPassword(password: string): Promise<string> {
  return argon2Hash(password, { ...PARAMS, salt: randomBytes(SALT_BYTES) })
}

/** 只接受 argon2id v=19 的 PHC 串；bcrypt / 其它算法一律 false（不抛错，防账号枚举） */
const PHC_RE = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const m = PHC_RE.exec(stored)
  if (!m) return false

  const [, , , , saltB64 = "", hashB64 = ""] = m
  if (Buffer.from(saltB64, "base64").length < 8) return false
  if (Buffer.from(hashB64, "base64").length < 16) return false

  try {
    // 先用库做一次完整校验（参数从 PHC 串里读，兼容历史 hash 的不同 m/t/p）
    if (!(await argon2Verify(stored, password))) return false
  } catch {
    // 畸形串、版本不符、参数越界都走这里，按校验失败处理
    return false
  }

  // 库已用常量时间比较，这里再显式做一次等长比较，防止将来换实现时退化
  const expected = Buffer.from(hashB64, "base64")
  const rehashed = await argon2Hash(password, {
    algorithm: ARGON2ID,
    memoryCost: Number(m[1]),
    timeCost: Number(m[2]),
    parallelism: Number(m[3]),
    outputLen: expected.length,
    salt: Buffer.from(saltB64, "base64"),
  })
  const actual = Buffer.from(rehashed.split("$").at(-1) ?? "", "base64")
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/** 账号不存在时也跑一次同成本的哈希，抹平响应时间差（防账号枚举） */
let dummyHash: Promise<string> | null = null
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hashPassword("moto-dummy-password")
  await verifyPassword(password, await dummyHash)
}
