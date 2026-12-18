/**
 * 零外部依赖 OOXML Excel (.xlsx) 多工作表生成器（T25）。
 * 复用现有 PKZIP 打包器（zip-builder.ts）输出标准 SpreadsheetML 工作簿，
 * Microsoft Excel / WPS / LibreOffice Calc / Google Sheets 均可直接打开。
 */
import { buildZipArchive } from "./zip-builder"

export type XlsxCellValue = string | number | boolean | null | undefined

export interface XlsxSheetInput {
  name: string
  rows: ReadonlyArray<ReadonlyArray<XlsxCellValue>>
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

function sanitizeSheetName(name: string, index: number): string {
  const cleaned = name.replace(/[\\/*?:[\]]/g, "_").trim().slice(0, 31)
  return cleaned || `Sheet${index + 1}`
}

function colLetter(colIndex: number): string {
  let n = colIndex + 1
  let out = ""
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

function buildWorksheetXml(rows: ReadonlyArray<ReadonlyArray<XlsxCellValue>>): string {
  const rowXmls: string[] = []
  for (let r = 0; r < rows.length; r++) {
    const cells = rows[r]!
    const cellXmls: string[] = []
    for (let c = 0; c < cells.length; c++) {
      const val = cells[c]
      if (val === null || val === undefined || val === "") continue
      const ref = `${colLetter(c)}${r + 1}`
      if (typeof val === "number" && Number.isFinite(val)) {
        cellXmls.push(`<c r="${ref}"><v>${val}</v></c>`)
      } else if (typeof val === "boolean") {
        cellXmls.push(`<c r="${ref}" t="b"><v>${val ? 1 : 0}</v></c>`)
      } else {
        cellXmls.push(`<c r="${ref}" t="inlineStr"><is><t>${escapeXml(String(val))}</t></is></c>`)
      }
    }
    rowXmls.push(`<row r="${r + 1}">${cellXmls.join("")}</row>`)
  }

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetData>${rowXmls.join("")}</sheetData>` +
    `</worksheet>`
  )
}

/** 构造合法多 Sheet OOXML .xlsx 二进制字节流 */
export function buildXlsxWorkbook(sheets: readonly XlsxSheetInput[]): Uint8Array {
  const normalized = sheets.map((s, idx) => ({
    name: sanitizeSheetName(s.name, idx),
    rows: s.rows,
  }))

  const sheetOverrides = normalized
    .map(
      (_, idx) =>
        `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join("")

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    sheetOverrides +
    `</Types>`

  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`

  const wbSheetsXml = normalized
    .map(
      (s, idx) =>
        `<sheet name="${escapeXml(s.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`,
    )
    .join("")

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>${wbSheetsXml}</sheets>` +
    `</workbook>`

  const wbRelsList = [
    ...normalized.map(
      (_, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`,
    ),
    `<Relationship Id="rId${normalized.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
  ].join("")

  const workbookRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    wbRelsList +
    `</Relationships>`

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>` +
    `<fills count="1"><fill><patternFill patternType="none"/></fill></fills>` +
    `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>` +
    `</styleSheet>`

  const enc = new TextEncoder()
  const entries = [
    { name: "[Content_Types].xml", data: enc.encode(contentTypes) },
    { name: "_rels/.rels", data: enc.encode(rootRels) },
    { name: "xl/workbook.xml", data: enc.encode(workbookXml) },
    { name: "xl/_rels/workbook.xml.rels", data: enc.encode(workbookRels) },
    { name: "xl/styles.xml", data: enc.encode(stylesXml) },
    ...normalized.map((s, idx) => ({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      data: enc.encode(buildWorksheetXml(s.rows)),
    })),
  ]

  return buildZipArchive(entries)
}
