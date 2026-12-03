import { useEffect, useState } from 'react'
import {
  downloadBytes,
  errorText,
  formatBytes,
  isEncryptedError,
  isPdfFile,
  readFile,
} from '../utils/helpers'
import { openPdf, type OpenedPdf } from '../utils/pdfjs'
import { organizePdf, type OrganizePage } from '../utils/pdf'
import PdfDrop from './PdfDrop'
import PdfPageGrid from './PdfPageGrid'

interface Source {
  file: File
  bytes: ArrayBuffer
}

export default function OrganizePanel() {
  const [source, setSource] = useState<Source | null>(null)
  const [opened, setOpened] = useState<OpenedPdf | null>(null)
  const [pages, setPages] = useState<OrganizePage[]>([])
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    return () => {
      if (opened) void opened.destroy()
    }
  }, [opened])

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
      const next = await openPdf(bytes)
      setSource({ file, bytes })
      setOpened(next)
      setPages(
        Array.from({ length: next.doc.numPages }, (_, index) => ({
          pageNumber: index + 1,
          rotation: 0,
        })),
      )
      setSelected(new Set())
    } catch (cause) {
      setOpened(null)
      setSource(null)
      setPages([])
      setError(
        isEncryptedError(cause) ? '该 PDF 已加密，暂不支持加密 PDF' : '无法解析该 PDF，请确认文件完整',
      )
    } finally {
      setBusy(false)
    }
  }

  const toggle = (pageNumber: number) => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(pageNumber)) next.delete(pageNumber)
      else next.add(pageNumber)
      return next
    })
  }

  const moveSelected = (direction: -1 | 1) => {
    if (selected.size === 0) return
    const indices = pages
      .map((page, index) => (selected.has(page.pageNumber) ? index : -1))
      .filter((index) => index >= 0)
    if (direction === -1 && indices[0] === 0) return
    if (direction === 1 && indices[indices.length - 1] === pages.length - 1) return

    const next = [...pages]
    const ordered = direction === -1 ? indices : [...indices].reverse()
    for (const index of ordered) {
      const target = index + direction
      ;[next[index], next[target]] = [next[target], next[index]]
    }
    setPages(next)
  }

  const rotateSelected = () => {
    if (selected.size === 0) return
    setPages((current) =>
      current.map((page) =>
        selected.has(page.pageNumber) ? { ...page, rotation: (page.rotation + 90) % 360 } : page,
      ),
    )
  }

  const deleteSelected = () => {
    if (selected.size === 0) return
    if (selected.size >= pages.length) {
      setError('至少保留一页')
      return
    }
    setPages((current) => current.filter((page) => !selected.has(page.pageNumber)))
    setSelected(new Set())
    setError('')
  }

  const apply = async () => {
    if (!source || pages.length === 0) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const bytes = await organizePdf(source.bytes, pages)
      downloadBytes(bytes, 'organized.pdf', 'application/pdf')
      setNotice(`已生成 organized.pdf（${pages.length} 页）`)
    } catch (cause) {
      setError(`生成失败：${errorText(cause)}`)
    } finally {
      setBusy(false)
    }
  }

  const reset = () => {
    if (!opened) return
    setPages(
      Array.from({ length: opened.doc.numPages }, (_, index) => ({
        pageNumber: index + 1,
        rotation: 0,
      })),
    )
    setSelected(new Set())
    setError('')
    setNotice('')
  }

  return (
    <section className="pdf-panel">
      <header className="pdf-head">
        <div>
          <h2 className="pdf-title">页面整理</h2>
          <p className="pdf-desc">点选缩略图后调整顺序、旋转或删除页面，最后生成新的 PDF。</p>
        </div>
      </header>

      <PdfDrop
        accept="application/pdf,.pdf"
        label="选择或拖入一份 PDF"
        hint="缩略图按原页面渲染，不会上传"
        disabled={busy}
        onFiles={handleFiles}
      />

      {error && <p className="pdf-notice is-error">{error}</p>}
      {notice && <p className="pdf-notice is-ok">{notice}</p>}
      {busy && <p className="pdf-hint">正在处理…</p>}

      {source && opened ? (
        <>
          <div className="pdf-file-card">
            <span className="pdf-file__name" title={source.file.name}>
              {source.file.name}
            </span>
            <span className="pdf-file__meta">
              {opened.doc.numPages} 页 · {formatBytes(source.file.size)}
            </span>
          </div>

          <div className="pdf-toolbar">
            <span className="pdf-hint">已选 {selected.size} 页</span>
            <button
              type="button"
              className="ghost-button"
              disabled={selected.size === 0 || busy}
              onClick={() => moveSelected(-1)}
            >
              左移
            </button>
            <button
              type="button"
              className="ghost-button"
              disabled={selected.size === 0 || busy}
              onClick={() => moveSelected(1)}
            >
              右移
            </button>
            <button
              type="button"
              className="ghost-button"
              disabled={selected.size === 0 || busy}
              onClick={rotateSelected}
            >
              旋转 90°
            </button>
            <button
              type="button"
              className="ghost-button"
              disabled={selected.size === 0 || busy}
              onClick={deleteSelected}
            >
              删除
            </button>
            <button
              type="button"
              className="ghost-button"
              disabled={selected.size === 0 || busy}
              onClick={() => setSelected(new Set())}
            >
              取消选择
            </button>
          </div>

          <div className="pdf-grid-wrap">
            <PdfPageGrid doc={opened.doc} pages={pages} selected={selected} onToggle={toggle} />
            {pages.length === 0 && <p className="pdf-empty">页面已全部删除，请重置后再试。</p>}
          </div>

          <div className="pdf-actions">
            <button
              type="button"
              className="primary-button"
              disabled={busy || pages.length === 0}
              onClick={() => void apply()}
            >
              {busy ? '处理中…' : '生成并下载'}
            </button>
            <button type="button" className="ghost-button" disabled={busy} onClick={reset}>
              重置
            </button>
            <button
              type="button"
              className="ghost-button"
              disabled={busy}
              onClick={() => {
                setSource(null)
                setOpened(null)
                setPages([])
                setSelected(new Set())
                setError('')
                setNotice('')
              }}
            >
              换文件
            </button>
          </div>
        </>
      ) : null}
    </section>
  )
}
