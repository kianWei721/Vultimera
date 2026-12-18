/**
 * 图形验证码（T03）。
 *
 * 安全红线：
 *   本实现全部使用向量 <path> 轮廓 + 顶点抖动 + 随机旋转/缩放 + 干扰线/噪点，SVG 中绝不出现 <text>。
 *   服务端仅在 Redis/KV 存储答案的 SHA-256 哈希，校验时原子 GETDEL 单次消费，防止重放。
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto"
import { CAPTCHA_LENGTH, CAPTCHA_TTL_SECONDS } from "@moto/shared"
import { kvGetDel, kvSetEx } from "./redis-store"

/** 剔除易混淆字符 0/O、1/I/L */
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
const KEY_PREFIX = "moto:captcha:"

/**
 * 32 个字符的向量笔画模板（局部坐标 16×24，渲染时逐顶点注入随机扰动并输出为 <path>）。
 * 使用纯数字数组避免任何字形文本线索泄漏。
 */
type PathCmd =
  | readonly ["M", number, number]
  | readonly ["L", number, number]
  | readonly ["C", number, number, number, number, number, number]

const GLYPH_STROKES: Record<string, readonly (readonly PathCmd[])[]> = {
  "2": [[["M", 2, 6], ["C", 2, 1.5, 14, 1.5, 14, 7], ["C", 14, 11.5, 7, 15, 2, 22], ["L", 14.5, 22]]],
  "3": [[["M", 2.5, 5], ["C", 4, 1.5, 13.5, 1.5, 13.5, 6.5], ["C", 13.5, 10, 9.5, 11.5, 6, 12], ["C", 10.5, 12.5, 14.5, 14, 14.5, 18], ["C", 14.5, 22.5, 4, 22.5, 2, 19]]],
  "4": [[["M", 12, 22], ["L", 12, 2], ["L", 2, 15.5], ["L", 15, 15.5]]],
  "5": [[["M", 14, 2], ["L", 3, 2], ["L", 2.5, 11], ["C", 5.5, 9, 14, 10, 14, 16], ["C", 14, 22, 5, 23, 2, 19.5]]],
  "6": [[["M", 13, 4], ["C", 9, 1, 3, 4, 2.2, 12], ["C", 2, 19, 5, 22, 9, 22], ["C", 13, 22, 14.5, 19, 14.5, 16], ["C", 14.5, 12, 11.5, 10.5, 8, 10.5], ["C", 5, 10.5, 3, 12, 2.2, 14.5]]],
  "7": [[["M", 2, 2.5], ["L", 14.5, 2.5], ["L", 6, 22]]],
  "8": [[["M", 8, 11.5], ["C", 4, 11.5, 2.5, 9, 2.5, 6.5], ["C", 2.5, 3, 5, 2, 8, 2], ["C", 11, 2, 13.5, 3, 13.5, 6.5], ["C", 13.5, 9, 12, 11.5, 8, 11.5], ["C", 4, 11.5, 1.8, 14, 1.8, 17], ["C", 1.8, 20.5, 4.5, 22, 8, 22], ["C", 11.5, 22, 14.2, 20.5, 14.2, 17], ["C", 14.2, 14, 12, 11.5, 8, 11.5]]],
  "9": [[["M", 13.8, 10], ["C", 12.5, 12.5, 10.5, 14, 7.5, 14], ["C", 4, 14, 2, 11.5, 2, 8], ["C", 2, 4, 4.5, 2, 8, 2], ["C", 12, 2, 14.2, 5, 14.2, 11], ["C", 14.2, 18.5, 10.5, 22, 4, 22]]],
  A: [[["M", 1.5, 22], ["L", 8, 2], ["L", 14.5, 22]], [["M", 4, 15.5], ["L", 12, 15.5]]],
  B: [[["M", 2.5, 2], ["L", 2.5, 22]], [["M", 2.5, 2], ["L", 9, 2], ["C", 13, 2, 14, 4.5, 14, 7], ["C", 14, 9.5, 12, 11.5, 9, 11.5], ["L", 2.5, 11.5]], [["M", 2.5, 11.5], ["L", 9.5, 11.5], ["C", 13.5, 11.5, 14.8, 14, 14.8, 17], ["C", 14.8, 20, 12.5, 22, 9, 22], ["L", 2.5, 22]]],
  C: [[["M", 14, 6], ["C", 12, 2, 5, 1.5, 3, 6], ["C", 1.5, 9.5, 1.5, 14.5, 3, 18], ["C", 5, 22.5, 12, 22, 14, 18]]],
  D: [[["M", 2.5, 2], ["L", 2.5, 22], ["L", 8, 22], ["C", 13, 22, 14.8, 18, 14.8, 12], ["C", 14.8, 6, 13, 2, 8, 2], ["L", 2.5, 2]]],
  E: [[["M", 14, 2], ["L", 2.5, 2], ["L", 2.5, 22], ["L", 14, 22]], [["M", 2.5, 12], ["L", 12, 12]]],
  F: [[["M", 14, 2], ["L", 2.5, 2], ["L", 2.5, 22]], [["M", 2.5, 12], ["L", 12, 12]]],
  G: [[["M", 14, 6], ["C", 12, 2, 5, 1.5, 3, 6], ["C", 1.5, 9.5, 1.5, 14.5, 3, 18], ["C", 5, 22.5, 12, 22, 14, 19], ["L", 14, 13], ["L", 9, 13]]],
  H: [[["M", 2.5, 2], ["L", 2.5, 22]], [["M", 13.5, 2], ["L", 13.5, 22]], [["M", 2.5, 12], ["L", 13.5, 12]]],
  J: [[["M", 4, 2], ["L", 14, 2]], [["M", 11, 2], ["L", 11, 17], ["C", 11, 21, 7.5, 22.5, 4, 21.5], ["C", 2.5, 21, 2, 20, 1.5, 18.5]]],
  K: [[["M", 2.5, 2], ["L", 2.5, 22]], [["M", 14, 2], ["L", 3, 12], ["L", 14.5, 22]]],
  M: [[["M", 1.5, 22], ["L", 1.5, 2], ["L", 8, 14], ["L", 14.5, 2], ["L", 14.5, 22]]],
  N: [[["M", 2.5, 22], ["L", 2.5, 2], ["L", 13.5, 22], ["L", 13.5, 2]]],
  P: [[["M", 2.5, 22], ["L", 2.5, 2], ["L", 9, 2], ["C", 13.5, 2, 14.8, 4.5, 14.8, 7.5], ["C", 14.8, 10.5, 13, 13, 9, 13], ["L", 2.5, 13]]],
  Q: [[["M", 8, 2], ["C", 3.5, 2, 1.8, 6, 1.8, 12], ["C", 1.8, 18, 3.5, 22, 8, 22], ["C", 12.5, 22, 14.2, 18, 14.2, 12], ["C", 14.2, 6, 12.5, 2, 8, 2]], [["M", 10, 17], ["L", 15, 22.5]]],
  R: [[["M", 2.5, 22], ["L", 2.5, 2], ["L", 9, 2], ["C", 13.5, 2, 14.8, 4.5, 14.8, 7.5], ["C", 14.8, 10.5, 13, 13, 9, 13], ["L", 2.5, 13]], [["M", 9, 13], ["L", 14.5, 22]]],
  S: [[["M", 13.5, 5], ["C", 11.5, 2, 4.5, 1.5, 2.8, 5.5], ["C", 1.8, 9, 5, 11, 8.8, 12], ["C", 12.8, 13, 15, 15, 14, 18.5], ["C", 13, 22.5, 5, 23, 2, 19]]],
  T: [[["M", 1, 2.5], ["L", 15, 2.5]], [["M", 8, 2.5], ["L", 8, 22]]],
  U: [[["M", 2.5, 2], ["L", 2.5, 15], ["C", 2.5, 20, 5, 22, 8, 22], ["C", 11, 22, 13.5, 20, 13.5, 15], ["L", 13.5, 2]]],
  V: [[["M", 1.5, 2], ["L", 8, 22], ["L", 14.5, 2]]],
  W: [[["M", 1, 2], ["L", 4.5, 22], ["L", 8, 10], ["L", 11.5, 22], ["L", 15, 2]]],
  X: [[["M", 2, 2], ["L", 14, 22]], [["M", 14, 2], ["L", 2, 22]]],
  Y: [[["M", 1.5, 2], ["L", 8, 12], ["L", 14.5, 2]], [["M", 8, 12], ["L", 8, 22]]],
  Z: [[["M", 2, 2.5], ["L", 14, 2.5], ["L", 2, 22], ["L", 14, 22]]],
}

const GLYPH_COLORS = ["#5d9ee3", "#7ec0f8", "#4682B4", "#8cc4ff", "#66a7ea"] as const

function jitter(n: number, spreadTenths = 6): string {
  const delta = randomInt(-spreadTenths, spreadTenths + 1) / 10
  return (n + delta).toFixed(1)
}

function buildPathData(cmds: readonly PathCmd[]): string {
  return cmds
    .map((c) => {
      if (c[0] === "C") {
        return `C${jitter(c[1])} ${jitter(c[2])} ${jitter(c[3])} ${jitter(c[4])} ${jitter(c[5])} ${jitter(c[6])}`
      }
      return `${c[0]}${jitter(c[1])} ${jitter(c[2])}`
    })
    .join(" ")
}

function hashAnswer(code: string): string {
  return createHash("sha256").update(code.trim().toUpperCase()).digest("hex")
}

export function generateCaptchaCode(length = CAPTCHA_LENGTH): string {
  let out = ""
  for (let i = 0; i < length; i++) {
    out += ALPHABET[randomInt(0, ALPHABET.length)] ?? "A"
  }
  return out
}

/** 渲染纯 <path> 轮廓验证码 SVG（零 <text> 元素） */
export function renderCaptchaSvg(code: string): string {
  const width = 160
  const height = 56

  const noiseLines: string[] = []
  for (let i = 0; i < 6; i++) {
    const x1 = randomInt(4, width - 4)
    const y1 = randomInt(4, height - 4)
    const x2 = randomInt(4, width - 4)
    const y2 = randomInt(4, height - 4)
    const alpha = (randomInt(14, 28) / 100).toFixed(2)
    noiseLines.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(255,255,255,${alpha})" stroke-width="1.2"/>`,
    )
  }

  const wavePaths: string[] = []
  for (let i = 0; i < 2; i++) {
    const yStart = randomInt(10, height - 10)
    const yCtrl = randomInt(4, height - 4)
    const yEnd = randomInt(10, height - 10)
    wavePaths.push(
      `<path d="M4 ${yStart} Q80 ${yCtrl} 156 ${yEnd}" stroke="rgba(102,167,234,0.28)" stroke-width="1.4" fill="none"/>`,
    )
  }

  const noiseDots: string[] = []
  for (let i = 0; i < 14; i++) {
    const cx = randomInt(8, width - 8)
    const cy = randomInt(8, height - 8)
    const r = (randomInt(8, 16) / 10).toFixed(1)
    noiseDots.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="rgba(255,255,255,0.16)"/>`)
  }

  const chars = code.toUpperCase().split("")
  const stepX = 33
  const baseStart = 18
  const glyphGroups = chars.map((ch, idx) => {
    const strokes = GLYPH_STROKES[ch] ?? GLYPH_STROKES["X"]!
    const tx = baseStart + idx * stepX + randomInt(-2, 3)
    const ty = 16 + randomInt(-4, 5)
    const angle = randomInt(-16, 17)
    const scale = (randomInt(94, 108) / 100).toFixed(2)
    const color = GLYPH_COLORS[randomInt(0, GLYPH_COLORS.length)] ?? "#66a7ea"
    const strokeWidth = (randomInt(26, 33) / 10).toFixed(1)
    const paths = strokes
      .map(
        (s) =>
          `<path d="${buildPathData(s)}" stroke="${color}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
      )
      .join("")
    return `<g transform="translate(${tx} ${ty}) rotate(${angle} 8 12) scale(${scale})">${paths}</g>`
  })

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none">`,
    `<rect width="${width}" height="${height}" rx="16" fill="#151515"/>`,
    `<rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="15" stroke="rgba(255,255,255,0.08)"/>`,
    ...noiseLines,
    ...noiseDots,
    ...glyphGroups,
    ...wavePaths,
    `</svg>`,
  ].join("")
}

export interface CaptchaChallenge {
  captchaId: string
  svg: string
  expiresAt: string
  imageDataUrl: string
}

export async function createCaptcha(): Promise<CaptchaChallenge> {
  const code = generateCaptchaCode()
  const captchaId = `cap_${randomBytes(16).toString("base64url")}`
  const svg = renderCaptchaSvg(code)
  const expiresAt = new Date(Date.now() + CAPTCHA_TTL_SECONDS * 1000).toISOString()

  await kvSetEx(`${KEY_PREFIX}${captchaId}`, hashAnswer(code), CAPTCHA_TTL_SECONDS)

  return {
    captchaId,
    svg,
    expiresAt,
    imageDataUrl: `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`,
  }
}

/** 单次原子消费校验：返回 ok / expired / invalid */
export async function verifyCaptcha(captchaId: string, code: string): Promise<"ok" | "expired" | "invalid"> {
  const trimmedId = captchaId.trim()
  const trimmedCode = code.trim()
  if (!trimmedId || !trimmedCode) return "invalid"

  const expectedHex = await kvGetDel(`${KEY_PREFIX}${trimmedId}`)
  if (!expectedHex) return "expired"

  const actualHex = hashAnswer(trimmedCode)
  const a = Buffer.from(expectedHex, "utf8")
  const b = Buffer.from(actualHex, "utf8")
  if (a.length !== b.length || !timingSafeEqual(a, b)) return "invalid"
  return "ok"
}

export interface PowChallenge {
  captchaId: string
  salt: string
  difficulty: number
  expiresAt: string
}

const POW_KEY_PREFIX = "moto:pow:"
const POW_DIFFICULTY_BITS = 16

function hasLeadingZeroBits(digest: Buffer, bits: number): boolean {
  const fullBytes = Math.floor(bits / 8)
  const remBits = bits % 8
  for (let i = 0; i < fullBytes; i++) {
    if (digest[i] !== 0) return false
  }
  if (remBits > 0) {
    const mask = 0xff << (8 - remBits)
    if (((digest[fullBytes] ?? 0) & mask) !== 0) return false
  }
  return true
}

/** 生成无感人机 PoW 挑战（离线/私有化可用，不依赖外网第三方服务） */
export async function createPowChallenge(): Promise<PowChallenge> {
  const captchaId = `pow_${randomBytes(16).toString("base64url")}`
  const salt = randomBytes(16).toString("hex")
  const expiresAt = new Date(Date.now() + CAPTCHA_TTL_SECONDS * 1000).toISOString()

  await kvSetEx(
    `${POW_KEY_PREFIX}${captchaId}`,
    JSON.stringify({ salt, difficulty: POW_DIFFICULTY_BITS }),
    CAPTCHA_TTL_SECONDS,
  )

  return {
    captchaId,
    salt,
    difficulty: POW_DIFFICULTY_BITS,
    expiresAt,
  }
}

/** 原子消费 PoW 挑战并签发一次性验证码令牌，复用既有 verifyCaptcha() 校验链 */
export async function verifyPowAndIssueToken(
  captchaId: string,
  nonce: string,
): Promise<{ status: "ok"; captchaId: string; captchaCode: string } | { status: "expired" | "invalid" }> {
  const trimmedId = captchaId.trim()
  const trimmedNonce = nonce.trim()
  if (!trimmedId.startsWith("pow_") || !trimmedNonce || trimmedNonce.length > 64) {
    return { status: "invalid" }
  }

  const raw = await kvGetDel(`${POW_KEY_PREFIX}${trimmedId}`)
  if (!raw) return { status: "expired" }

  let parsed: { salt?: string; difficulty?: number }
  try {
    parsed = JSON.parse(raw) as { salt?: string; difficulty?: number }
  } catch {
    return { status: "invalid" }
  }

  if (!parsed.salt || typeof parsed.difficulty !== "number") {
    return { status: "invalid" }
  }

  const digest = createHash("sha256").update(`${parsed.salt}:${trimmedNonce}`).digest()
  if (!hasLeadingZeroBits(digest, parsed.difficulty)) {
    return { status: "invalid" }
  }

  const issuedId = `vfy_${randomBytes(16).toString("base64url")}`
  const issuedCode = randomBytes(12).toString("base64url")
  await kvSetEx(`${KEY_PREFIX}${issuedId}`, hashAnswer(issuedCode), CAPTCHA_TTL_SECONDS)

  return { status: "ok", captchaId: issuedId, captchaCode: issuedCode }
}
