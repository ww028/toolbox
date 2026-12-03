import { useState } from 'react'
import { PDFDocument } from 'pdf-lib'
import {
  downloadBytes,
  errorText,
  formatBytes,
  isEncryptedError,
  isPdfFile,
  parsePageRange,
  readFile,
  zipFiles,
} from '../utils/helpers'
import { extractPages, splitPdf } from '../utils/pdf'
import PdfDrop from './PdfDrop'

interface Source {
  file: File
  bytes: ArrayBuffer
  pageCount: number
}

export default function SplitPanel() {
  const [source, setSource] = useState<Source | null>(null)
  const [range, setRange] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const handleFiles = async (files: File[]) => {
    const file = files[0]
    if (!file) return
    if (!isPdfFile(file)) {
      setError('请选择 PDF 文件')
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const bytes = await readFile(file)
      const document = await PDFDocument.load(bytes)
      const pageCount = document.getPageCount()
      setSource({ file, bytes, pageCount })
      setRange(`1-${pageCount}`)
    } catch (cause) {
      setSource(null)
      setError(
        isEncryptedError(cause) ? '该 PDF 已加密，暂不支持加密 PDF' : '无法解析该 PDF，请确认文件完整',
      )
    } finally {
      setBusy(false)
    }
  }

  const parse = () => {
    if (!source) return null
    const parsed = parsePageRange(range, source.pageCount)
    if ('error' in parsed) {
      setError(parsed.error)
      return null
    }
    setError('')
    return parsed.pages
  }

  const extract = async () => {
    if (!source) return
    const pages = parse()
    if (!pages) return
    setBusy(true)
    setNotice('')
    try {
      const bytes = await extractPages(source.bytes, pages)
      downloadBytes(bytes, 'extracted.pdf', 'application/pdf')
      setNotice(`已提取 ${pages.length} 页，生成 extracted.pdf`)
    } catch (cause) {
      setError(`提取失败：${errorText(cause)}`)
    } finally {
      setBusy(false)
    }
  }

  const splitAll = async () => {
    if (!source) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const results = await splitPdf(source.bytes)
      const zip = zipFiles(
        Object.fromEntries(results.map((result) => [result.filename, result.bytes])),
      )
      downloadBytes(zip, 'split-pages.zip', 'application/zip')
      setNotice(`已拆分为 ${results.length} 个 PDF，打包为 split-pages.zip`)
    } catch (cause) {
      setError(`拆分失败：${errorText(cause)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="pdf-panel">
      <header className="pdf-head">
        <div>
          <h2 className="pdf-title">拆分 / 提取</h2>
          <p className="pdf-desc">按页码范围提取一页或多页，或把每一页拆成独立 PDF 并打包下载。</p>
        </div>
      </header>

      <PdfDrop
        accept="application/pdf,.pdf"
        label="选择或拖入一份 PDF"
        hint="只处理当前浏览器里的文件"
        disabled={busy}
        onFiles={handleFiles}
      />

      {error && <p className="pdf-notice is-error">{error}</p>}
      {notice && <p className="pdf-notice is-ok">{notice}</p>}

      {source && (
        <>
          <div className="pdf-file-card">
            <span className="pdf-file__name" title={source.file.name}>
              {source.file.name}
            </span>
            <span className="pdf-file__meta">
              {source.pageCount} 页 · {formatBytes(source.file.size)}
            </span>
          </div>

          <div className="pdf-form-row">
            <label className="pdf-field">
              <span className="pdf-label">提取页码</span>
              <input
                className="pdf-input"
                value={range}
                onChange={(event) => setRange(event.target.value)}
                placeholder="例如 1-3,5"
                disabled={busy}
              />
            </label>
            <span className="pdf-hint">支持 1-3,5 与中文逗号；超出 1-{source.pageCount} 会提示。</span>
          </div>

          <div className="pdf-actions">
            <button type="button" className="primary-button" disabled={busy} onClick={() => void extract()}>
              {busy ? '处理中…' : '提取并下载'}
            </button>
            <button type="button" className="ghost-button" disabled={busy} onClick={() => void splitAll()}>
              按页拆分（ZIP）
            </button>
            <button
              type="button"
              className="ghost-button"
              disabled={busy}
              onClick={() => {
                setSource(null)
                setRange('')
                setNotice('')
                setError('')
              }}
            >
              换文件
            </button>
          </div>
          {source.pageCount > 200 && (
            <p className="pdf-hint">当前文件超过 200 页，按页拆分可能生成较大的 ZIP 并占用较多内存。</p>
          )}
        </>
      )}
    </section>
  )
}
