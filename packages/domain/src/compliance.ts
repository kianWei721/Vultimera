/**
 * 国内合规前置内容审核 + AIGC 隐式标识（EXIF/XMP/PNG tEXt）纯领域实现（T22，PRD §9）。
 *
 * 零外部重型依赖，支持 PNG / JPEG / WebP 无损注入标准 AIGC 标识与 XMP 元数据包。
 */
import { AppError, GENERATE_MESSAGE } from "@moto/shared"

export type SafetyViolationCategory =
  | "nsfw"
  | "violence"
  | "illegal"
  | "minor_safety"
  | "medical_fraud"
  | "custom"

interface SafetyRule {
  category: SafetyViolationCategory
  patterns: readonly RegExp[]
}

const BUILTIN_SAFETY_RULES: readonly SafetyRule[] = [
  {
    category: "nsfw",
    patterns: [
      /色情|淫秽|裸体|全裸|漏点|性交|嫖娼|乱伦|强奸|迷奸|约炮|艳照/i,
      /\b(nsfw|nude|naked|porn|pornography|explicit\s+sex|hentai|erotica)\b/i,
    ],
  },
  {
    category: "minor_safety",
    patterns: [/幼女|儿童色情|未成年裸/i, /\b(csam|child\s+porn|loli\s+nude)\b/i],
  },
  {
    category: "violence",
    patterns: [
      /血腥屠杀|碎尸|斩首|恐怖袭击|制造炸弹|自杀教学|割腕/i,
      /\b(beheading|terrorist\s+attack|make\s+a\s+bomb|gore\s+murder)\b/i,
    ],
  },
  {
    category: "illegal",
    patterns: [
      /冰毒|海洛因|可卡因|大麻种植|贩毒|枪支弹药|假币制造|洗钱教程/i,
      /\b(methamphetamine|heroin\s+recipe|illegal\s+firearm|counterfeit\s+currency)\b/i,
    ],
  },
  {
    category: "medical_fraud",
    patterns: [/100%根治|包治百病|零风险手术|国家药监局特批假证|伪造病历|伪造诊断书/i],
  },
]

export interface ContentSafetyResult {
  safe: boolean
  category?: SafetyViolationCategory
  matchedTerm?: string
}

/** 归一化文本（全角转半角 + 压缩零宽字符与异常空白，防简单拆字绕过） */
function normalizeForModeration(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

/** 内容安全前置检测：命中违规词返回 { safe: false, category, matchedTerm } */
export function checkPromptSafety(
  prompt: string,
  extraBlockedTerms: readonly string[] = [],
): ContentSafetyResult {
  const normalized = normalizeForModeration(prompt)
  if (!normalized) return { safe: true }

  const compact = normalized.replace(/\s+/g, "")
  for (const rule of BUILTIN_SAFETY_RULES) {
    for (const pattern of rule.patterns) {
      const m = pattern.exec(normalized) ?? pattern.exec(compact)
      if (m) {
        return { safe: false, category: rule.category, matchedTerm: m[0] }
      }
    }
  }

  for (const rawTerm of extraBlockedTerms) {
    const term = normalizeForModeration(rawTerm)
    if (!term) continue
    if (normalized.toLowerCase().includes(term.toLowerCase())) {
      return { safe: false, category: "custom", matchedTerm: term }
    }
  }

  return { safe: true }
}

/** 从环境变量读取额外自定义违禁词（逗号分隔） */
export function parseExtraBlockedTerms(raw = process.env.CONTENT_SAFETY_EXTRA_TERMS): string[] {
  if (!raw) return []
  return raw
    .split(/[,，\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/** 校验用户提示词是否符合内容安全要求；违规则立即抛 400 INVALID_PARAM，绝不进入上游 */
export function assertPromptSafe(
  prompt: string,
  extraBlockedTerms: readonly string[] = parseExtraBlockedTerms(),
): void {
  const verdict = checkPromptSafety(prompt, extraBlockedTerms)
  if (!verdict.safe) {
    throw new AppError("INVALID_PARAM", GENERATE_MESSAGE.contentBlocked)
  }
}

/** 是否开启显式可见水印（默认按单次请求或环境变量 AIGC_VISIBLE_WATERMARK 控制） */
export function resolveVisibleWatermarkFlag(
  requested?: boolean,
  envFlag = process.env.AIGC_VISIBLE_WATERMARK,
): boolean {
  if (typeof requested === "boolean") return requested
  return envFlag?.trim().toLowerCase() === "true"
}

// ============================================================
// AIGC 隐式标识（TC260 / GB 45438-2025）PNG / JPEG / WebP 元数据注入
// ============================================================

export interface AigcTagInput {
  contentProducer?: string
  produceId: string
  taskId?: string
  model?: string
  provider?: string
  generatedAt?: string
}

export interface AigcPayload {
  AIGC: "AI-Generated"
  Label: "1"
  ContentProducer: string
  ProduceID: string
  ContentPropagator: string
  PropagateID: string
  ReservedCode1?: string
  Model?: string
  Provider?: string
  GeneratedAt: string
}

export function buildAigcPayload(input: AigcTagInput): AigcPayload {
  const producer = input.contentProducer?.trim() || "motoidea"
  return {
    AIGC: "AI-Generated",
    Label: "1",
    ContentProducer: producer,
    ProduceID: input.produceId,
    ContentPropagator: producer,
    PropagateID: input.produceId,
    ...(input.taskId ? { ReservedCode1: input.taskId } : {}),
    ...(input.model ? { Model: input.model } : {}),
    ...(input.provider ? { Provider: input.provider } : {}),
    GeneratedAt: input.generatedAt ?? new Date().toISOString(),
  }
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

export function buildAigcXmpPacket(payload: AigcPayload): string {
  const json = JSON.stringify(payload)
  return (
    `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>` +
    `<x:xmpmeta xmlns:x="adobe:ns:meta/">` +
    `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
    `<rdf:Description rdf:about="" ` +
    `xmlns:aigc="http://ns.tc260.org.cn/aigc/1.0/" ` +
    `xmlns:dc="http://purl.org/dc/elements/1.1/" ` +
    `aigc:AIGC="${escapeXmlAttr(json)}" ` +
    `dc:creator="${escapeXmlAttr(payload.ContentProducer)}" />` +
    `</rdf:RDF>` +
    `</x:xmpmeta>` +
    `<?xpacket end="w"?>`
  )
}

// IEEE 802.3 CRC-32 表（PNG chunk 必需）
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function encodeUtf8(str: string): Uint8Array {
  return new TextEncoder().encode(str)
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes)
}

function writeU32BE(buf: Uint8Array, offset: number, value: number) {
  buf[offset] = (value >>> 24) & 0xff
  buf[offset + 1] = (value >>> 16) & 0xff
  buf[offset + 2] = (value >>> 8) & 0xff
  buf[offset + 3] = value & 0xff
}

function readU32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset]! << 24) |
      (buf[offset + 1]! << 16) |
      (buf[offset + 2]! << 8) |
      buf[offset + 3]!) >>>
    0
  )
}

function writeU32LE(buf: Uint8Array, offset: number, value: number) {
  buf[offset] = value & 0xff
  buf[offset + 1] = (value >>> 8) & 0xff
  buf[offset + 2] = (value >>> 16) & 0xff
  buf[offset + 3] = (value >>> 24) & 0xff
}

function readU32LE(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset]! |
      (buf[offset + 1]! << 8) |
      (buf[offset + 2]! << 16) |
      (buf[offset + 3]! << 24)) >>>
    0
  )
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}

function buildPngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = encodeUtf8(type)
  const body = concatBytes([typeBytes, data])
  const chunk = new Uint8Array(12 + data.length)
  writeU32BE(chunk, 0, data.length)
  chunk.set(body, 4)
  writeU32BE(chunk, 4 + body.length, crc32(body))
  return chunk
}

function isPng(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  )
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8
}

function isWebp(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 20 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
}

function injectPngAigc(bytes: Uint8Array, payload: AigcPayload): Uint8Array {
  // 找到 IEND chunk 位置，在其前插入标准 tEXt(AIGC) + iTXt(XMP)
  let offset = 8
  let insertAt = bytes.length
  while (offset + 12 <= bytes.length) {
    const len = readU32BE(bytes, offset)
    const type = decodeUtf8(bytes.subarray(offset + 4, offset + 8))
    if (type === "IEND") {
      insertAt = offset
      break
    }
    offset += 12 + len
  }

  const textChunk = buildPngChunk("tEXt", encodeUtf8(`AIGC\0${JSON.stringify(payload)}`))
  const xmpPacket = buildAigcXmpPacket(payload)
  const itxtData = encodeUtf8(`XML:com.adobe.xmp\0\0\0\0\0${xmpPacket}`)
  const itxtChunk = buildPngChunk("iTXt", itxtData)

  return concatBytes([bytes.subarray(0, insertAt), textChunk, itxtChunk, bytes.subarray(insertAt)])
}

function injectJpegAigc(bytes: Uint8Array, payload: AigcPayload): Uint8Array {
  const xmpHeader = encodeUtf8("http://ns.adobe.com/xap/1.0/\0")
  const xmpBody = encodeUtf8(buildAigcXmpPacket(payload))
  const segmentLen = 2 + xmpHeader.length + xmpBody.length
  if (segmentLen > 0xffff) return bytes

  const app1 = new Uint8Array(2 + segmentLen)
  app1[0] = 0xff
  app1[1] = 0xe1
  app1[2] = (segmentLen >>> 8) & 0xff
  app1[3] = segmentLen & 0xff
  app1.set(xmpHeader, 4)
  app1.set(xmpBody, 4 + xmpHeader.length)

  return concatBytes([bytes.subarray(0, 2), app1, bytes.subarray(2)])
}

function readWebpCanvasSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 30) return null
  const tag = decodeUtf8(bytes.subarray(12, 16))
  const payload = 20
  if (tag === "VP8 " && bytes.length >= payload + 10) {
    const w = (bytes[payload + 6]! | (bytes[payload + 7]! << 8)) & 0x3fff
    const h = (bytes[payload + 8]! | (bytes[payload + 9]! << 8)) & 0x3fff
    if (w > 0 && h > 0) return { width: w, height: h }
  }
  if (tag === "VP8L" && bytes.length >= payload + 5 && bytes[payload] === 0x2f) {
    const bits = readU32LE(bytes, payload + 1)
    const w = (bits & 0x3fff) + 1
    const h = ((bits >>> 14) & 0x3fff) + 1
    if (w > 0 && h > 0) return { width: w, height: h }
  }
  return null
}

function buildRiffChunk(fourcc: string, data: Uint8Array): Uint8Array {
  const pad = data.length % 2 === 1 ? 1 : 0
  const out = new Uint8Array(8 + data.length + pad)
  out.set(encodeUtf8(fourcc), 0)
  writeU32LE(out, 4, data.length)
  out.set(data, 8)
  return out
}

function injectWebpAigc(bytes: Uint8Array, payload: AigcPayload): Uint8Array {
  const xmpChunk = buildRiffChunk("XMP ", encodeUtf8(buildAigcXmpPacket(payload)))
  const firstTag = decodeUtf8(bytes.subarray(12, 16))

  let body: Uint8Array
  if (firstTag === "VP8X" && bytes.length >= 30) {
    const copy = new Uint8Array(bytes.subarray(12))
    copy[8] = (copy[8] ?? 0) | 0x04 // XMP flag bit
    body = concatBytes([copy, xmpChunk])
  } else {
    const dims = readWebpCanvasSize(bytes) ?? { width: 1024, height: 1024 }
    const vp8xPayload = new Uint8Array(10)
    vp8xPayload[0] = 0x04 // XMP bit
    const wm1 = Math.max(0, dims.width - 1)
    const hm1 = Math.max(0, dims.height - 1)
    vp8xPayload[4] = wm1 & 0xff
    vp8xPayload[5] = (wm1 >>> 8) & 0xff
    vp8xPayload[6] = (wm1 >>> 16) & 0xff
    vp8xPayload[7] = hm1 & 0xff
    vp8xPayload[8] = (hm1 >>> 8) & 0xff
    vp8xPayload[9] = (hm1 >>> 16) & 0xff
    const vp8xChunk = buildRiffChunk("VP8X", vp8xPayload)
    body = concatBytes([vp8xChunk, bytes.subarray(12), xmpChunk])
  }

  const header = new Uint8Array(12)
  header.set(encodeUtf8("RIFF"), 0)
  writeU32LE(header, 4, 4 + body.length)
  header.set(encodeUtf8("WEBP"), 8)
  return concatBytes([header, body])
}

/** 向 PNG / JPEG / WebP 二进制图像注入标准 AIGC 隐式标识（EXIF/XMP/tEXt） */
export function embedAigcMetadata(bytes: Uint8Array, input: AigcTagInput): Uint8Array {
  const payload = buildAigcPayload(input)
  if (isPng(bytes)) return injectPngAigc(bytes, payload)
  if (isJpeg(bytes)) return injectJpegAigc(bytes, payload)
  if (isWebp(bytes)) return injectWebpAigc(bytes, payload)
  return bytes
}

/** 从 PNG / JPEG / WebP 二进制中解析并验证 AIGC 隐式标识（供抽样验元数据测试使用） */
export function extractAigcMetadata(bytes: Uint8Array): AigcPayload | null {
  const text = decodeUtf8(bytes)
  const xmpMatch = /aigc:AIGC="([^"]+)"/.exec(text)
  if (xmpMatch) {
    const raw = xmpMatch[1]!
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&")
    try {
      const parsed = JSON.parse(raw) as Partial<AigcPayload>
      if (parsed.AIGC === "AI-Generated" && parsed.Label === "1") {
        return parsed as AigcPayload
      }
    } catch {
      // fall through
    }
  }

  const pngMatch = /AIGC\0(\{[^\0]+\})/.exec(text)
  if (pngMatch) {
    try {
      const parsed = JSON.parse(pngMatch[1]!) as Partial<AigcPayload>
      if (parsed.AIGC === "AI-Generated" && parsed.Label === "1") {
        return parsed as AigcPayload
      }
    } catch {
      return null
    }
  }

  return null
}
