import { useState } from 'react'
import { PDFDocument } from 'pdf-lib'
import {
  downloadBytes,
  errorText,
  formatBytes,
  isEncryptedError,
  isPdfFile,
  readFile,
} from '../utils/helpers'
import { mergePdfs } from '../utils/pdf'
import PdfDrop from './PdfDrop'

interface MergeItem {
  id: string
  file: File
  bytes: ArrayBuffer
  pageCount: number
}

export default function MergePanel() {
  const [items, setItems] = useState<MergeItem[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const handleFiles = async (files: File[]) => {
    setError('')
    setNotice('')
    setBusy(true)
    const nextItems: MergeItem[] = []

    for (const file of files) {
      if (!isPdfFile(file)) {
        setError(`「${file.name}」不是 PDF 文件`)
        continue
      }
      if (file.size > 50 * 1024 * 1024) {
        setError(`「${file.name}」超过 50 MB，处理时可能占用较多内存`)
      }
      try {
        const bytes = await readFile(file)
        const document = await PDFDocument.load(bytes)
        nextItems.push({
          id: crypto.randomUUID(),
          file,
          bytes,
          pageCount: document.getPageCount(),
        })
      } catch (cause) {
        setError(
          isEncryptedError(cause)
            ? `「${file.name}」已加密，暂不支持加密 PDF`
            : `无法解析「${file.name}」，请确认文件完整`,
        )
      }
    }

    if (nextItems.length > 0) setItems((current) => [...current, ...nextItems])
    setBusy(false)
  }

  const move = (index: number, direction: -1 | 1) => {
    setItems((current) => {
      const target = index + direction
      if (target < 0 || target >= current.length) return current
      const next = [...current]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  const merge = async () => {
    if (items.length === 0) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const bytes = await mergePdfs(items.map((item) => item.bytes))
      downloadBytes(bytes, 'merged.pdf', 'application/pdf')
      setNotice(`已生成 merged.pdf（${items.length} 份，共 ${totalPages} 页）`)
    } catch (cause) {
      setError(`合并失败：${errorText(cause)}`)
    } finally {
      setBusy(false)
    }
  }

  const totalPages = items.reduce((sum, item) => sum + item.pageCount, 0)
  const totalSize = items.reduce((sum, item) => sum + item.file.size, 0)

  return (
    <section className="pdf-panel">
      <header className="pdf-head">
        <div>
          <h2 className="pdf-title">合并 PDF</h2>
          <p className="pdf-desc">把多份 PDF 按列表顺序合并成一份，文件只在当前浏览器处理。</p>
        </div>
      </header>

      <PdfDrop
        accept="application/pdf,.pdf"
        multiple
        label="选择或拖入多份 PDF"
        hint="按列表顺序合并，可上移/下移调整"
        disabled={busy}
        onFiles={handleFiles}
      />

      {error && <p className="pdf-notice is-error">{error}</p>}
      {notice && <p className="pdf-notice is-ok">{notice}</p>}
      {busy && <p className="pdf-hint">正在读取文件…</p>}

      {items.length > 0 && (
        <>
          <div className="pdf-summary">
            共 {items.length} 份 · {totalPages} 页 · {formatBytes(totalSize)}
          </div>
          <ol className="pdf-file-list">
            {items.map((item, index) => (
              <li key={item.id} className="pdf-file">
                <span className="pdf-file__index">{index + 1}</span>
                <span className="pdf-file__name" title={item.file.name}>
                  {item.file.name}
                </span>
                <span className="pdf-file__meta">
                  {item.pageCount} 页 · {formatBytes(item.file.size)}
                </span>
                <span className="pdf-file__actions">
                  <button
                    type="button"
                    className="ghost-button"
                    disabled={busy || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    上移
                  </button>
                  <button
                    type="button"
                    className="ghost-button"
                    disabled={busy || index === items.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    下移
                  </button>
                  <button
                    type="button"
                    className="link-button link-button--danger"
                    disabled={busy}
                    onClick={() => setItems((current) => current.filter((entry) => entry.id !== item.id))}
                  >
                    移除
                  </button>
                </span>
              </li>
            ))}
          </ol>
          <div className="pdf-actions">
            <button type="button" className="primary-button" disabled={busy} onClick={() => void merge()}>
              {busy ? '处理中…' : '合并并下载'}
            </button>
            <button
              type="button"
              className="ghost-button"
              disabled={busy}
              onClick={() => {
                setItems([])
                setNotice('')
                setError('')
              }}
            >
              清空
            </button>
          </div>
        </>
      )}
    </section>
  )
}
