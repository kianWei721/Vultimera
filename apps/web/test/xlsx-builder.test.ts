import { describe, expect, it } from "vitest"
import { buildXlsxWorkbook } from "../lib/xlsx-builder"

describe("T25 zero-dep OOXML .xlsx workbook builder", () => {
  it("生成标准 PKZIP + OOXML 三工作表 .xlsx 文件", () => {
    const bytes = buildXlsxWorkbook([
      { name: "MarginDaily", rows: [["Day", "Revenue", "Cost"], ["2026-11-24", 16, 3.2]] },
      { name: "Distribution", rows: [["Day", "CommissionPts"], ["2026-11-24", 220]] },
      { name: "Tenants", rows: [["Tenant", "RechargeCny"], ["Clinic A", 500]] },
    ])

    // PKZIP 魔数 PK\x03\x04
    expect(bytes[0]).toBe(0x50)
    expect(bytes[1]).toBe(0x4b)
    expect(bytes[2]).toBe(0x03)
    expect(bytes[3]).toBe(0x04)

    const text = Buffer.from(bytes).toString("utf8")
    expect(text).toContain("[Content_Types].xml")
    expect(text).toContain("xl/workbook.xml")
    expect(text).toContain("xl/worksheets/sheet1.xml")
    expect(text).toContain("xl/worksheets/sheet2.xml")
    expect(text).toContain("xl/worksheets/sheet3.xml")
    expect(text).toContain("MarginDaily")
    expect(text).toContain("Clinic A")
  })
})
