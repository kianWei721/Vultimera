import { generateKeyPairSync } from "node:crypto"
import { describe, expect, it } from "vitest"
import {
  computeMachineFingerprint,
  isLicenseModuleEnabled,
  signLicensePayload,
  verifyLicenseOffline,
  type LicensePayload,
} from "../lib/license"

describe("T27 私有化离线 RSA-2048 License 验签", () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  })

  const machineA = computeMachineFingerprint({
    cpuModel: "Intel Xeon Gold 6330",
    boardSerial: "BOARD-SN-001",
    macAddresses: ["00:16:3e:01:02:03"],
  })
  const machineB = computeMachineFingerprint({
    cpuModel: "Intel Xeon Gold 6330",
    boardSerial: "BOARD-SN-999",
    macAddresses: ["00:16:3e:99:88:77"],
  })

  const validPayload: LicensePayload = {
    version: 1,
    tenant_name: "美莱医美集团私有化节点",
    machine_id: machineA,
    issued_at: "2026-11-01T00:00:00.000Z",
    expires_at: "2027-11-01T00:00:00.000Z",
    max_concurrency: 16,
    modules: ["generate", "factory", "distribution", "reports"],
  }

  it("正常 License 离线 RSA 验签通过，支持并发数与模块开关判定", () => {
    const signed = signLicensePayload(validPayload, privateKey)
    const res = verifyLicenseOffline({
      licenseText: JSON.stringify(signed),
      publicKeyPem: publicKey,
      machineId: machineA,
      now: new Date("2026-11-24T12:00:00.000Z"),
    })
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.license.tenant_name).toBe("美莱医美集团私有化节点")
      expect(res.license.max_concurrency).toBe(16)
      expect(isLicenseModuleEnabled(res.license, "factory")).toBe(true)
      expect(isLicenseModuleEnabled(res.license, "unknown_mod")).toBe(false)
    }
  })

  it("改机器码 → 拒绝启动并返回 LICENSE_MISMATCH", () => {
    const signed = signLicensePayload(validPayload, privateKey)
    const res = verifyLicenseOffline({
      licenseText: JSON.stringify(signed),
      publicKeyPem: publicKey,
      machineId: machineB,
      now: new Date("2026-11-24T12:00:00.000Z"),
    })
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.code).toBe("LICENSE_MISMATCH")
      expect(res.message).toContain("LICENSE_MISMATCH")
    }
  })

  it("改系统时间到过期后 → 拒绝启动并返回 LICENSE_EXPIRED；篡改载荷 → LICENSE_INVALID_SIGNATURE", () => {
    const signed = signLicensePayload(validPayload, privateKey)

    const expired = verifyLicenseOffline({
      licenseText: JSON.stringify(signed),
      publicKeyPem: publicKey,
      machineId: machineA,
      now: new Date("2027-11-02T00:00:00.000Z"),
    })
    expect(expired.ok).toBe(false)
    if (!expired.ok) expect(expired.code).toBe("LICENSE_EXPIRED")

    // 篡改过期时间延长有效期 → 签名失败
    const tampered = {
      ...signed,
      payload: { ...signed.payload, expires_at: "2099-12-31T00:00:00.000Z" },
    }
    const tamperedRes = verifyLicenseOffline({
      licenseText: JSON.stringify(tampered),
      publicKeyPem: publicKey,
      machineId: machineA,
      now: new Date("2026-11-24T12:00:00.000Z"),
    })
    expect(tamperedRes.ok).toBe(false)
    if (!tamperedRes.ok) expect(tamperedRes.code).toBe("LICENSE_INVALID_SIGNATURE")
  })
})
