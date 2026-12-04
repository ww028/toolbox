import { useMemo, useRef, useState } from 'react'
import { downloadBlob, downloadText, safeFilename } from '@/lib/download'
import { parseSpreadsheet, type SheetData } from './parse'
import './style.css'

const PREVIEW_ROWS = 500

interface SortState {
  index: number
  dir: 1 | -1
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function uniqueHeaders(first: string[] | undefined, count: number): string[] {
  const used = new Set<string>()
  return Array.from({ length: count }, (_, index) => {
    const base = (first?.[index] || `列 ${index + 1}`).trim() || `列 ${index + 1}`
    let name = base
    let suffix = 2
    while (used.has(name)) {
      name = `${base} (${suffix})`
      suffix += 1
    }
    used.add(name)
    return name
  })
}

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

export default function SheetToolsPage() {
  const inputRef = useRef<HTMLInputElement>(null)
  const [fileName, setFileName] = useState('')
  const [fileSize, setFileSize] = useState(0)
  const [sheets, setSheets] = useState<SheetData[]>([])
  const [active, setActive] = useState(0)
  const [hasHeader, setHasHeader] = useState(true)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<SortState | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const sheet = sheets[active]

  const { headers, body } = useMemo(() => {
    if (!sheet) return { headers: [] as string[], body: [] as string[][] }
    let count = 0
    for (const row of sheet.rows) count = Math.max(count, row.length)
    const first = hasHeader ? sheet.rows[0] : undefined
    return {
      headers: uniqueHeaders(first, count),
      body: hasHeader ? sheet.rows.slice(1) : sheet.rows,
    }
  }, [sheet, hasHeader])

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    let rows = keyword
      ? body.filter((row) => row.some((cell) => cell.toLowerCase().includes(keyword)))
      : body
    if (sort) {
      rows = [...rows].sort((a, b) => {
        const left = a[sort.index] ?? ''
        const right = b[sort.index] ?? ''
        const leftNumber = Number(left.replace(/,/g, ''))
        const rightNumber = Number(right.replace(/,/g, ''))
        if (left !== '' && right !== '' && Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) {
          return (leftNumber - rightNumber) * sort.dir
        }
        return left.localeCompare(right, 'zh-CN') * sort.dir
      })
    }
    return rows
  }, [body, query, sort])

  const preview = filtered.slice(0, PREVIEW_ROWS)

  const pick = async (file: File) => {
    setLoading(true)
    setError('')
    setSheets([])
    setFileName('')
    setSort(null)
    setQuery('')
    try {
      const result = await parseSpreadsheet(file)
      if (result.error) {
        setError(result.error)
        return
      }
      setSheets(result.sheets)
      setActive(0)
      setFileName(file.name)
      setFileSize(file.size)
    } catch {
      setError('读取文件失败')
    } finally {
      setLoading(false)
    }
  }

  const toggleSort = (index: number) => {
    setSort((current) =>
      current?.index === index
        ? { index, dir: current.dir === 1 ? -1 : 1 }
        : { index, dir: 1 },
    )
  }

  const baseName = () => {
    const base = fileName.replace(/\.[^.]+$/, '') || 'table'
    return `${safeFilename(base)}-${safeFilename(sheet?.name || 'sheet')}`
  }

  const exportCsv = () => {
    if (!sheet) return
    const lines = [headers, ...filtered.map((row) => headers.map((_, index) => row[index] ?? ''))]
    const csv = `\uFEFF${lines.map((row) => row.map(csvCell).join(',')).join('\r\n')}`
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${baseName()}.csv`)
  }

  const exportJson = () => {
    if (!sheet) return
    const objects = filtered.map((row) =>
      Object.fromEntries(headers.map((header, index) => [header, row[index] ?? ''])),
    )
    downloadText(JSON.stringify(objects, null, 2), `${baseName()}.json`, 'application/json;charset=utf-8')
  }

  const clear = () => {
    setFileName('')
    setFileSize(0)
    setSheets([])
    setActive(0)
    setQuery('')
    setSort(null)
    setError('')
    if (inputRef.current) inputRef.current.value = ''
  }

  return (
    <section className="page page--wide sheet-page">
      <header className="page-header">
        <div>
          <h1 className="page__title">表格工具</h1>
          <p className="page__subtitle">
            打开 CSV、TSV 或 Excel，排序、搜索并导出为 CSV / JSON，文件不会上传。
          </p>
        </div>
      </header>

      <div className="sheet-panel">
        <label className="sheet-upload">
          {loading ? '正在解析…' : '选择或拖入表格文件'}
          <span>支持 .csv / .tsv / .xlsx / .xls，单文件不超过 20 MB</span>
          <input
            ref={inputRef}
            type="file"
            accept=".csv,.tsv,.xlsx,.xls,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={loading}
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void pick(file)
            }}
          />
        </label>

        {error && <p className="sheet-notice is-error">{error}</p>}
        {sheets.length > 0 && sheet && (
          <>
            <div className="sheet-toolbar">
              <div className="sheet-file">
                <strong title={fileName}>{fileName}</strong>
                <span>{formatBytes(fileSize)} · {sheet.rows.length} 行</span>
              </div>
              {sheets.length > 1 && (
                <label className="sheet-field">
                  工作表
                  <select value={active} onChange={(event) => { setActive(Number(event.target.value)); setSort(null) }}>
                    {sheets.map((item, index) => <option key={item.name} value={index}>{item.name}</option>)}
                  </select>
                </label>
              )}
              <label className="sheet-check">
                <input type="checkbox" checked={hasHeader} onChange={(event) => { setHasHeader(event.target.checked); setSort(null) }} />
                首行作为表头
              </label>
              <label className="sheet-field sheet-field--search">
                搜索
                <input className="sheet-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="包含匹配所有单元格" />
              </label>
              <button type="button" className="ghost-button" onClick={exportCsv}>导出 CSV</button>
              <button type="button" className="ghost-button" onClick={exportJson}>导出 JSON</button>
              <button type="button" className="ghost-button" onClick={clear}>清空</button>
            </div>

            <div className="sheet-stats">
              显示 {preview.length} / {filtered.length} 行
              {query && `（已从 ${body.length} 行中筛选）`}
              {sheet.truncated && ` · 文件超过 10 万行，仅读取前 10 万行`}
              {sort && ` · 按「${headers[sort.index]}」${sort.dir === 1 ? '升序' : '降序'}`}
            </div>

            {filtered.length === 0 ? (
              <p className="sheet-empty">没有匹配的行。</p>
            ) : (
              <div className="sheet-table-wrap">
                <table className="sheet-table">
                  <thead>
                    <tr>
                      <th className="sheet-index">#</th>
                      {headers.map((header, index) => (
                        <th key={header}>
                          <button type="button" onClick={() => toggleSort(index)}>
                            {header}
                            {sort?.index === index && <span>{sort.dir === 1 ? ' ↑' : ' ↓'}</span>}
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        <td className="sheet-index">{rowIndex + 1}</td>
                        {headers.map((_, columnIndex) => {
                          const value = row[columnIndex] ?? ''
                          return <td key={columnIndex} title={value}>{value}</td>
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {filtered.length > PREVIEW_ROWS && (
              <p className="sheet-hint">当前结果超过 {PREVIEW_ROWS} 行，页面只渲染前 {PREVIEW_ROWS} 行；导出仍包含全部筛选结果。</p>
            )}
          </>
        )}
      </div>
    </section>
  )
}
