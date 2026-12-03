import { useEffect, useState } from 'react'
import { downloadBlob } from '@/lib/download'
import {
  blobToBytes,
  downloadBytes,
  errorText,
  formatBytes,
  isEncryptedError,
  isPdfFile,
  padPageNumber,
  readFile,
  zipFiles,
} from '../utils/helpers'
import { openPdf, renderPageToImage, type OpenedPdf } from '../utils/pdfjs'
import PdfDrop from './PdfDrop'

interface Source {
  file: File
  bytes: ArrayBuffer
}

interface Output {
  page: number
  filename: string
  blob: Blob
  width: number
  height: number
}

type Format = 'png' | 'jpeg'

export default function PdfToImagesPanel() {
  const [source, setSource] = useState<Source | null>(null)
  const [opened, setOpened] = useState<OpenedPdf | null>(null)
  const [format, setFormat] = useState<Format>('png')
  const [scale, setScale] = useState(2)
  const [outputs, setOutputs] = useState<Output[]>([])
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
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
    setOutputs([])
    try {
      const bytes = await readFile(file)
      const next = await openPdf(bytes)
      setOpened(next)
      setSource({ file, bytes })
    } catch (cause) {
      setOpened(null)
      setSource(null)
      setError(
        isEncryptedError(cause) ? '该 PDF 已加密，暂不支持加密 PDF' : '无法解析该 PDF，请确认文件完整',
      )
    } finally {
      setBusy(false)
    }
  }

  const generate = async () => {
    if (!opened) return
    setBusy(true)
    setError('')
    setNotice('')
    setOutputs([])
    try {
      const results: Output[] = []
      const doc = opened.doc
      for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
        setProgress(`${pageNumber} / ${doc.numPages}`)
        const page = await doc.getPage(pageNumber)
        const rendered = await renderPageToImage(
          page,
          scale,
          format === 'png' ? 'image/png' : 'image/jpeg',
          0.92,
        )
        page.cleanup()
        results.push({
          page: pageNumber,
          filename: `page-${padPageNumber(pageNumber, doc.numPages)}.${format}`,
          blob: rendered.blob,
          width: rendered.width,
          height: rendered.height,
        })
      }
      setOutputs(results)
      setNotice(`已生成 ${results.length} 张图片`)
    } catch (cause) {
      setError(`导出失败：${errorText(cause)}`)
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  const downloadAll = async () => {
    if (outputs.length === 0) return
    setBusy(true)
    setError('')
    try {
      const files: Record<string, Uint8Array> = {}
      for (const output of outputs) {
        files[output.filename] = await blobToBytes(output.blob)
      }
      downloadBytes(zipFiles(files), 'pdf-images.zip', 'application/zip')
      setNotice('已打包 pdf-images.zip')
    } catch (cause) {
      setError(`打包失败：${errorText(cause)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="pdf-panel">
      <header className="pdf-head">
        <div>
          <h2 className="pdf-title">PDF 转图片</h2>
          <p className="pdf-desc">逐页导出 PNG 或 JPEG，可单页下载，也可打包成 ZIP。</p>
        </div>
      </header>

      <PdfDrop
        accept="application/pdf,.pdf"
        label="选择或拖入一份 PDF"
        hint="导出的是图片，原 PDF 的文本层会丢失"
        disabled={busy}
        onFiles={handleFiles}
      />

      {error && <p className="pdf-notice is-error">{error}</p>}
      {notice && <p className="pdf-notice is-ok">{notice}</p>}

      {source && opened && (
        <>
          <div className="pdf-file-card">
            <span className="pdf-file__name" title={source.file.name}>
              {source.file.name}
            </span>
            <span className="pdf-file__meta">
              {opened.doc.numPages} 页 · {formatBytes(source.file.size)}
            </span>
          </div>

          <div className="pdf-options">
            <div className="pdf-option-row">
              <span className="pdf-option-label">图片格式</span>
              <div className="pdf-pills" role="group" aria-label="图片格式">
                {(
                  [
                    ['png', 'PNG'],
                    ['jpeg', 'JPEG'],
                  ] as Array<[Format, string]>
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={`pdf-pill${format === value ? ' is-active' : ''}`}
                    onClick={() => setFormat(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="pdf-option-row">
              <span className="pdf-option-label">清晰度</span>
              <div className="pdf-pills" role="group" aria-label="清晰度">
                {[1, 2, 3].map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={`pdf-pill${scale === value ? ' is-active' : ''}`}
                    onClick={() => setScale(value)}
                  >
                    {value}x
                  </button>
                ))}
              </div>
            </div>
          </div>

          {opened.doc.numPages > 100 && (
            <p className="pdf-hint">当前文件超过 100 页，逐页导出会占用较多内存，建议分批处理。</p>
          )}

          <div className="pdf-actions">
            <button type="button" className="primary-button" disabled={busy} onClick={() => void generate()}>
              {busy ? `导出中 ${progress}` : '开始导出'}
            </button>
            <button
              type="button"
              className="ghost-button"
              disabled={busy}
              onClick={() => {
                setSource(null)
                setOpened(null)
                setOutputs([])
                setError('')
                setNotice('')
              }}
            >
              换文件
            </button>
          </div>

          {outputs.length > 0 && (
            <>
              <div className="pdf-summary">
                已生成 {outputs.length} 张 · 可单页下载或打包
              </div>
              <div className="pdf-output-list">
                {outputs.map((output) => (
                  <div key={output.page} className="pdf-output-item">
                    <span className="pdf-output-item__name">{output.filename}</span>
                    <span className="pdf-output-item__meta">
                      {output.width} × {output.height} · {formatBytes(output.blob.size)}
                    </span>
                    <button
                      type="button"
                      className="ghost-button"
                      onClick={() => downloadBlob(output.blob, output.filename)}
                    >
                      下载
                    </button>
                  </div>
                ))}
              </div>
              <div className="pdf-actions">
                <button type="button" className="primary-button" disabled={busy} onClick={() => void downloadAll()}>
                  打包 ZIP 下载
                </button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}
