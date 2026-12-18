import { describe, expect, it } from "vitest"
import { buildZipArchive, computeCrc32 } from "../lib/zip-builder"

describe("zip-builder (T11)", () => {
  it("computes standard IEEE CRC-32 for '123456789'", () => {
    const bytes = new TextEncoder().encode("123456789")
    expect(computeCrc32(bytes)).toBe(0xcbf43926)
  })

  it("builds valid PKZIP archive with UTF-8 Chinese filenames and EOCD footer", () => {
    const data1 = new TextEncoder().encode("hello-motoidea")
    const data2 = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
    const zip = buildZipArchive([
      { name: "鼻部案例/图1.txt", data: data1 },
      { name: "img.png", data: data2 },
    ])

    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
    // Local file header signature PK\x03\x04
    expect(view.getUint32(0, true)).toBe(0x04034b50)
    // UTF-8 flag bit 11 (0x0800)
    expect(view.getUint16(6, true)).toBe(0x0800)
    // EOCD signature PK\x05\x06 at tail - 22
    const eocdOffset = zip.byteLength - 22
    expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50)
    // Total entries = 2
    expect(view.getUint16(eocdOffset + 10, true)).toBe(2)
  })
})
