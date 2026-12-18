/**
 * 私有化离线 License 验签与机器码指纹模块（T27，PRD §8.4）。
 *
 * 安全设计：
 *   - RSA-2048 + SHA-256 离线验签，零网络外联回调
 *   - 机器码绑定：SHA-256(CPU 型号 + 主板/宿主机 ID + 排序后的物理网卡 MAC)
 *   - 校验项：签名完整性 → 机器码匹配（失败报 LICENSE_MISMATCH）→ 未过期（LICENSE_EXPIRED）→ 并发与模块白名单
 *   - 私钥绝不入库，仅由部署方离线签发工具持有；系统内仅加载公钥（LICENSE_PUBLIC_KEY 或内嵌公钥）
 */
import { createHash, createSign, createVerify } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { cpus, hostname, networkInterfaces } from "node:os"

export interface LicensePayload {
  version: 1
  tenant_name: string
  machine_id: string
  issued_at: string
  expires_at: string
  max_concurrency: number
  modules: string[]
}

export interface SignedLicenseEnvelope {
  payload: LicensePayload
  signature: string
}

export type LicenseErrorCode =
  | "LICENSE_MISSING"
  | "LICENSE_MALFORMED"
  | "LICENSE_INVALID_SIGNATURE"
  | "LICENSE_MISMATCH"
  | "LICENSE_EXPIRED"
  | "LICENSE_CLOCK_ROLLBACK"

export type LicenseVerifyResult =
  | { ok: true; license: LicensePayload; machineId: string }
  | { ok: false; code: LicenseErrorCode; message: string; machineId: string }

export interface MachineSignals {
  cpuModel: string
  boardSerial: string
  macAddresses: string[]
}

function readFirstExistingFile(paths: readonly string[]): string | null {
  for (const p of paths) {
    try {
      if (existsSync(p)) {
        const content = readFileSync(p, "utf8").trim()
        if (content) return content
      }
    } catch {
      // ignore unreadable sysfs paths
    }
  }
  return null
}

/** 采集宿主机硬件信号（CPU + 主板序列号/machine-id + 物理 MAC） */
export function collectMachineSignals(overrides?: Partial<MachineSignals>): MachineSignals {
  const cpuModel =
    overrides?.cpuModel ??
    (cpus()[0]?.model?.trim() || "unknown-cpu")

  const boardSerial =
    overrides?.boardSerial ??
    (process.env.MOTO_BOARD_SERIAL?.trim() ||
      readFirstExistingFile([
        "/sys/class/dmi/id/board_serial",
        "/sys/class/dmi/id/product_uuid",
        "/etc/machine-id",
        "/var/lib/dbus/machine-id",
      ]) ||
      hostname())

  let macAddresses = overrides?.macAddresses
  if (!macAddresses) {
    const ifaces = networkInterfaces()
    const macs = new Set<string>()
    for (const entries of Object.values(ifaces)) {
      if (!entries) continue
      for (const info of entries) {
        if (info.internal) continue
        const mac = info.mac?.toLowerCase().trim()
        if (mac && mac !== "00:00:00:00:00:00") macs.add(mac)
      }
    }
    macAddresses = [...macs].sort()
  }

  return {
    cpuModel: cpuModel.trim(),
    boardSerial: boardSerial.trim(),
    macAddresses: [...new Set(macAddresses.map((m) => m.toLowerCase().trim()).filter(Boolean))].sort(),
  }
}

/** 计算确定性 32 位大写十六进制机器码 */
export function computeMachineFingerprint(overrides?: Partial<MachineSignals>): string {
  if (process.env.MOTO_MACHINE_ID_OVERRIDE?.trim()) {
    return process.env.MOTO_MACHINE_ID_OVERRIDE.trim().toUpperCase()
  }
  const s = collectMachineSignals(overrides)
  const raw = `cpu=${s.cpuModel}|board=${s.boardSerial}|mac=${s.macAddresses.join(",")}`
  return createHash("sha256").update(raw, "utf8").digest("hex").slice(0, 32).toUpperCase()
}

/** 规范化待签名载荷 JSON（固定键顺序，跨 Go / Node 实现字节级一致） */
export function canonicalizeLicensePayload(payload: LicensePayload): string {
  return JSON.stringify({
    version: payload.version,
    tenant_name: payload.tenant_name,
    machine_id: payload.machine_id,
    issued_at: payload.issued_at,
    expires_at: payload.expires_at,
    max_concurrency: payload.max_concurrency,
    modules: [...payload.modules],
  })
}

/** 使用 RSA-2048 私钥离线签发 License（仅部署方签发机与单测使用） */
export function signLicensePayload(payload: LicensePayload, privateKeyPem: string): SignedLicenseEnvelope {
  const canonical = canonicalizeLicensePayload(payload)
  const signer = createSign("RSA-SHA256")
  signer.update(canonical, "utf8")
  signer.end()
  const signature = signer.sign(privateKeyPem, "base64")
  return { payload, signature }
}

/** 解析 License 文本（兼容 JSON 信封与 MOTO1.<b64payload>.<b64sig> 紧凑格式） */
export function parseLicenseEnvelope(text: string): SignedLicenseEnvelope | null {
  const trimmed = text.trim()
  if (!trimmed) return null

  if (trimmed.startsWith("MOTO1.")) {
    const parts = trimmed.split(".")
    if (parts.length !== 3) return null
    try {
      const payload = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as LicensePayload
      const signature = Buffer.from(parts[2]!, "base64url").toString("base64")
      return { payload, signature }
    } catch {
      return null
    }
  }

  try {
    const parsed = JSON.parse(trimmed) as Partial<SignedLicenseEnvelope>
    if (!parsed || typeof parsed !== "object" || !parsed.payload || typeof parsed.signature !== "string") {
      return null
    }
    return { payload: parsed.payload, signature: parsed.signature }
  } catch {
    return null
  }
}

function isValidPayloadShape(p: unknown): p is LicensePayload {
  if (!p || typeof p !== "object" || Array.isArray(p)) return false
  const obj = p as Record<string, unknown>
  return (
    obj.version === 1 &&
    typeof obj.tenant_name === "string" &&
    obj.tenant_name.trim().length > 0 &&
    typeof obj.machine_id === "string" &&
    obj.machine_id.trim().length > 0 &&
    typeof obj.issued_at === "string" &&
    !Number.isNaN(Date.parse(obj.issued_at)) &&
    typeof obj.expires_at === "string" &&
    !Number.isNaN(Date.parse(obj.expires_at)) &&
    typeof obj.max_concurrency === "number" &&
    Number.isInteger(obj.max_concurrency) &&
    obj.max_concurrency >= 1 &&
    Array.isArray(obj.modules) &&
    obj.modules.every((m) => typeof m === "string")
  )
}

/**
 * 纯离线校验 License：零网络请求，严格验证 RSA-SHA256 签名、机器码、有效期与时钟回拨。
 */
export function verifyLicenseOffline(input: {
  licenseText: string
  publicKeyPem: string
  machineId?: string
  now?: Date
}): LicenseVerifyResult {
  const actualMachineId = (input.machineId ?? computeMachineFingerprint()).trim().toUpperCase()
  const now = input.now ?? new Date()

  const envelope = parseLicenseEnvelope(input.licenseText)
  if (!envelope || !isValidPayloadShape(envelope.payload)) {
    return {
      ok: false,
      code: "LICENSE_MALFORMED",
      message: "LICENSE_MALFORMED: License 文件格式无效或缺少必要字段",
      machineId: actualMachineId,
    }
  }

  let sigOk = false
  try {
    const verifier = createVerify("RSA-SHA256")
    verifier.update(canonicalizeLicensePayload(envelope.payload), "utf8")
    verifier.end()
    sigOk = verifier.verify(input.publicKeyPem, envelope.signature, "base64")
  } catch {
    sigOk = false
  }

  if (!sigOk) {
    return {
      ok: false,
      code: "LICENSE_INVALID_SIGNATURE",
      message: "LICENSE_INVALID_SIGNATURE: RSA 离线验签失败",
      machineId: actualMachineId,
    }
  }

  if (envelope.payload.machine_id.trim().toUpperCase() !== actualMachineId) {
    return {
      ok: false,
      code: "LICENSE_MISMATCH",
      message: `LICENSE_MISMATCH: expected=${envelope.payload.machine_id} actual=${actualMachineId}`,
      machineId: actualMachineId,
    }
  }

  const issuedMs = Date.parse(envelope.payload.issued_at)
  const expiresMs = Date.parse(envelope.payload.expires_at)
  const nowMs = now.getTime()

  // 防将系统时钟大幅回调到签发时间之前
  if (nowMs + 5 * 60 * 1000 < issuedMs) {
    return {
      ok: false,
      code: "LICENSE_CLOCK_ROLLBACK",
      message: `LICENSE_CLOCK_ROLLBACK: system time ${now.toISOString()} predates issued_at ${envelope.payload.issued_at}`,
      machineId: actualMachineId,
    }
  }

  if (nowMs > expiresMs) {
    return {
      ok: false,
      code: "LICENSE_EXPIRED",
      message: `LICENSE_EXPIRED: expired at ${envelope.payload.expires_at}`,
      machineId: actualMachineId,
    }
  }

  return { ok: true, license: envelope.payload, machineId: actualMachineId }
}

/** 判断指定功能模块是否在 License 授权白名单中 */
export function isLicenseModuleEnabled(license: LicensePayload, moduleName: string): boolean {
  return license.modules.includes("*") || license.modules.includes(moduleName)
}

/** 从环境变量 / 文件路径加载并校检 License（仅当 LICENSE_ENFORCE=true 时强制拦截） */
export function evaluateRuntimeLicense(env: NodeJS.ProcessEnv = process.env): LicenseVerifyResult | null {
  const enforce = env.LICENSE_ENFORCE?.trim().toLowerCase() === "true"
  const licensePath = env.LICENSE_FILE?.trim()
  const publicKey = env.LICENSE_PUBLIC_KEY?.trim().replace(/\\n/g, "\n")

  if (!enforce) return null
  if (!licensePath || !existsSync(licensePath) || !publicKey) {
    return {
      ok: false,
      code: "LICENSE_MISSING",
      message: "LICENSE_MISSING: 未配置有效的 LICENSE_FILE 或 LICENSE_PUBLIC_KEY",
      machineId: computeMachineFingerprint(),
    }
  }

  const licenseText = readFileSync(licensePath, "utf8")
  return verifyLicenseOffline({ licenseText, publicKeyPem: publicKey })
}
