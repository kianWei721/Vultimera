/**
 * 极简零依赖 KV 存储（用于图形验证码与登录限流，T03）。
 *
 * - 当配置了 REDIS_URL 且非 vitest 单测环境时，直接走原生 TCP RESP2 连 Redis 7（零新增依赖）
 * - 单测环境或未配 REDIS_URL 时自动回落到进程内 TTL Map（支持原子 getDel 与窗口计数）
 */
import * as net from "node:net"

interface MemoryEntry {
  value: string
  expiresAt: number
}

const memoryMap = new Map<string, MemoryEntry>()

function purgeIfExpired(key: string): MemoryEntry | null {
  const entry = memoryMap.get(key)
  if (!entry) return null
  if (entry.expiresAt <= Date.now()) {
    memoryMap.delete(key)
    return null
  }
  return entry
}

export function resetMemoryStore(): void {
  memoryMap.clear()
}

function getRedisUrl(): URL | null {
  if (process.env.VITEST || process.env.NODE_ENV === "test") return null
  const raw = process.env.REDIS_URL?.trim()
  if (!raw) return null
  try {
    return new URL(raw)
  } catch {
    return null
  }
}

function encodeRespCommand(args: string[]): Buffer {
  const chunks: Buffer[] = [Buffer.from(`*${args.length}\r\n`, "utf8")]
  for (const arg of args) {
    const buf = Buffer.from(arg, "utf8")
    chunks.push(Buffer.from(`$${buf.length}\r\n`, "utf8"), buf, Buffer.from("\r\n", "utf8"))
  }
  return Buffer.concat(chunks)
}

type RespValue = string | number | null

function parseResp(buf: Buffer, offset = 0): { value: RespValue; nextOffset: number } | null {
  if (offset >= buf.length) return null
  const prefix = String.fromCharCode(buf[offset] ?? 0)
  const crlf = buf.indexOf("\r\n", offset)
  if (crlf === -1) return null

  if (prefix === "+") {
    return { value: buf.subarray(offset + 1, crlf).toString("utf8"), nextOffset: crlf + 2 }
  }
  if (prefix === "-") {
    throw new Error(`Redis error: ${buf.subarray(offset + 1, crlf).toString("utf8")}`)
  }
  if (prefix === ":") {
    return { value: Number(buf.subarray(offset + 1, crlf).toString("utf8")), nextOffset: crlf + 2 }
  }
  if (prefix === "$") {
    const len = Number(buf.subarray(offset + 1, crlf).toString("utf8"))
    if (len === -1) return { value: null, nextOffset: crlf + 2 }
    const start = crlf + 2
    const end = start + len
    if (buf.length < end + 2) return null
    return { value: buf.subarray(start, end).toString("utf8"), nextOffset: end + 2 }
  }
  throw new Error(`Unsupported RESP prefix: ${prefix}`)
}

async function execRedis(url: URL, commands: string[][]): Promise<RespValue[]> {
  const host = url.hostname || "127.0.0.1"
  const port = url.port ? Number(url.port) : 6379
  const allCmds: string[][] = []
  if (url.password) {
    const password = decodeURIComponent(url.password)
    if (url.username) allCmds.push(["AUTH", decodeURIComponent(url.username), password])
    else allCmds.push(["AUTH", password])
  }
  const dbIndex = url.pathname.replace(/^\//, "")
  if (dbIndex && /^\d+$/.test(dbIndex) && dbIndex !== "0") {
    allCmds.push(["SELECT", dbIndex])
  }
  const preambleCount = allCmds.length
  allCmds.push(...commands)

  const payload = Buffer.concat(allCmds.map(encodeRespCommand))

  return new Promise<RespValue[]>((resolve, reject) => {
    const socket = net.createConnection({ host, port })
    let received: Buffer = Buffer.alloc(0)
    const results: RespValue[] = []
    let settled = false

    const finish = (err: Error | null) => {
      if (settled) return
      settled = true
      socket.destroy()
      if (err) reject(err)
      else resolve(results.slice(preambleCount))
    }

    socket.setTimeout(2000, () => finish(new Error("Redis command timeout")))
    socket.on("error", (err) => finish(err))
    socket.on("connect", () => {
      socket.write(payload)
    })
    socket.on("data", (chunk: Buffer) => {
      received = Buffer.concat([received, chunk])
      let offset = 0
      try {
        while (results.length < allCmds.length) {
          const parsed = parseResp(received, offset)
          if (!parsed) break
          results.push(parsed.value)
          offset = parsed.nextOffset
        }
        if (offset > 0) received = received.subarray(offset)
        if (results.length >= allCmds.length) finish(null)
      } catch (e) {
        finish(e instanceof Error ? e : new Error(String(e)))
      }
    })
  })
}

const INCR_WINDOW_LUA =
  "local c = redis.call('INCR', KEYS[1]); if c == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1])) end; return c"

function isDevFallbackAllowed(): boolean {
  return process.env.NODE_ENV === "development"
}

export async function kvSetEx(key: string, value: string, ttlSeconds: number): Promise<void> {
  const url = getRedisUrl()
  if (url) {
    try {
      await execRedis(url, [["SET", key, value, "EX", String(ttlSeconds)]])
      return
    } catch (err) {
      if (!isDevFallbackAllowed()) throw err
    }
  }
  memoryMap.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 })
}

export async function kvGetDel(key: string): Promise<string | null> {
  const url = getRedisUrl()
  if (url) {
    try {
      const [val] = await execRedis(url, [["GETDEL", key]])
      return typeof val === "string" ? val : null
    } catch (err) {
      if (!isDevFallbackAllowed()) throw err
    }
  }
  const entry = purgeIfExpired(key)
  if (!entry) return null
  memoryMap.delete(key)
  return entry.value
}

export async function kvGet(key: string): Promise<string | null> {
  const url = getRedisUrl()
  if (url) {
    const [val] = await execRedis(url, [["GET", key]])
    return typeof val === "string" ? val : null
  }
  const entry = purgeIfExpired(key)
  return entry ? entry.value : null
}

export async function kvGetInt(key: string): Promise<number> {
  const url = getRedisUrl()
  if (url) {
    const [val] = await execRedis(url, [["GET", key]])
    return typeof val === "string" ? Number.parseInt(val, 10) || 0 : 0
  }
  const entry = purgeIfExpired(key)
  return entry ? Number.parseInt(entry.value, 10) || 0 : 0
}

export async function kvIncrWindow(key: string, windowSeconds: number): Promise<number> {
  const url = getRedisUrl()
  if (url) {
    const [val] = await execRedis(url, [["EVAL", INCR_WINDOW_LUA, "1", key, String(windowSeconds)]])
    return typeof val === "number" ? val : Number(val) || 1
  }
  const existing = purgeIfExpired(key)
  if (existing) {
    const next = (Number.parseInt(existing.value, 10) || 0) + 1
    existing.value = String(next)
    return next
  }
  memoryMap.set(key, { value: "1", expiresAt: Date.now() + windowSeconds * 1000 })
  return 1
}

export async function kvDel(key: string): Promise<void> {
  const url = getRedisUrl()
  if (url) {
    await execRedis(url, [["DEL", key]])
    return
  }
  memoryMap.delete(key)
}

/** 仅在原记录未过期且未被换码的情况下更新或消费，避免并发请求误删新验证码。 */
export async function kvCompareExchange(
  key: string, expected: string, next?: { value: string; ttl: number },
): Promise<boolean> {
  const url = getRedisUrl()
  if (url) {
    const script = `
      if redis.call("GET", KEYS[1]) ~= ARGV[1] then return 0 end
      if ARGV[2] then
        redis.call("SET", KEYS[1], ARGV[2], "EX", ARGV[3])
      else
        redis.call("DEL", KEYS[1])
      end
      return 1`
    const args = next ? [next.value, String(next.ttl)] : []
    const [changed] = await execRedis(url, [["EVAL", script, "1", key, expected, ...args]])
    return changed === 1
  }
  if (purgeIfExpired(key)?.value !== expected) return false
  if (next) memoryMap.set(key, { value: next.value, expiresAt: Date.now() + next.ttl * 1000 })
  else memoryMap.delete(key)
  return true
}

/** 登录及改密验证码不能在多实例间回落到不同的进程内存。 */
export function verificationStoreConfigured(): boolean {
  return process.env.NODE_ENV === "test" || getRedisUrl()?.protocol === "redis:"
}
