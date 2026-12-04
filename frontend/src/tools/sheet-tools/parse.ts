import * as XLSX from 'xlsx'

export const MAX_FILE_BYTES = 20 * 1024 * 1024
export const MAX_ROWS = 100_000

export interface SheetData {
  name: string
  rows: string[][]
  truncated: boolean
}

export interface ParseResult {
  sheets: SheetData[]
  error?: string
}

export async function parseSpreadsheet(file: File): Promise<ParseResult> {
  if (file.size > MAX_FILE_BYTES) {
    return { sheets: [], error: `文件超过 ${MAX_FILE_BYTES / 1024 / 1024} MB，请先拆分或压缩` }
  }

  try {
    // CSV/TSV 必须按 UTF-8 文本读，否则 SheetJS 会把中文当成单字节文本
    const text = /\.(csv|tsv)$/i.test(file.name)
    const data = text ? await file.text() : await file.arrayBuffer()
    const workbook = XLSX.read(data, {
      type: text ? 'string' : 'array',
      cellDates: true,
      raw: false,
      ...(text ? { codepage: 65001 } : {}),
      ...(/\.tsv$/i.test(file.name) ? { FS: '\t' } : {}),
    })
    const sheets: SheetData[] = []

    for (const name of workbook.SheetNames) {
      const worksheet = workbook.Sheets[name]
      if (!worksheet) continue
      const raw = XLSX.utils.sheet_to_json<unknown[]>(worksheet, {
        header: 1,
        defval: '',
        blankrows: false,
        raw: false,
      })
      const rows = raw.map((row) =>
        (Array.isArray(row) ? row : [row]).map((cell) =>
          cell === null || cell === undefined ? '' : String(cell).trim(),
        ),
      )
      const truncated = rows.length > MAX_ROWS
      sheets.push({
        name,
        rows: truncated ? rows.slice(0, MAX_ROWS) : rows,
        truncated,
      })
    }

    if (sheets.length === 0 || sheets.every((sheet) => sheet.rows.length === 0)) {
      return { sheets: [], error: '表格没有可读取的数据' }
    }
    return { sheets }
  } catch {
    return { sheets: [], error: '无法解析这个文件，请确认是 CSV 或 Excel' }
  }
}
