import { useEffect, useRef, useState } from 'react'
import {
  downloadBytes,
  errorText,
  formatBytes,
  isImageFile,
} from '../utils/helpers'
import { convertImageToPng, imagesToPdf } from '../utils/pdf'
import PdfDrop from './PdfDrop'

interface ImageItem {
  id: string
  file: File
  url: string
  width: number
  height: number
  bytes: Uint8Array
  kind: 'jpg' | 'png'
}

type PageSize = 'a4-portrait' | 'a4-landscape' | 'fit'

const PAGE_SIZES: Array<{ value: PageSize; label: string }> = [
  { value: 'a4-portrait', label: 'A4 纵向' },
  { value: 'a4-landscape', label: 'A4 横向' },
  { value: 'fit', label: '跟随图片' },
]

const MARGINS = [
  { value: 0, label: '无' },
  { value: 12, label: '小' },
  { value: 24, label: '中' },
  { value: 36, label: '大' },
]

export default function ImagesToPdfPanel() {
  const [items, setItems] = useState<ImageItem[]>([])
  const [pageSize, setPageSize] = useState<PageSize>('a4-portrait')
  const [margin, setMargin] = useState(24)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const urlsRef = useRef<string[]>([])

  useEffect(() => {
    urlsRef.current = items.map((item) => item.url)
  }, [items])

  useEffect(() => {
    return () => {
      urlsRef.current.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [])

  const prepare = async (file: File): Promise<ImageItem> => {
    const url = URL.createObjectURL(file)
    try {
      const image = new Image()
      image.src = url
      await image.decode()

      let bytes: Uint8Array
      let kind: 'jpg' | 'png'
      if (file.type === 'image/jpeg') {
        bytes = new Uint8Array(await file.arrayBuffer())
        kind = 'jpg'
      } else if (file.type === 'image/png') {
        bytes = new Uint8Array(await file.arrayBuffer())
        kind = 'png'
      } else {
        bytes = await convertImageToPng(file)
        kind = 'png'
      }

      return {
        id: crypto.randomUUID(),
        file,
        url,
        width: image.naturalWidth,
        height: image.naturalHeight,
        bytes,
        kind,
      }
    } catch (cause) {
      URL.revokeObjectURL(url)
      throw cause
    }
  }

  const handleFiles = async (files: File[]) => {
    setBusy(true)
    setError('')
    setNotice('')
    const nextItems: ImageItem[] = []
    for (const file of files) {
      if (!isImageFile(file)) {
        setError(`「${file.name}」不是支持的图片格式`)
        continue
      }
      try {
        nextItems.push(await prepare(file))
      } catch {
        setError(`「${file.name}」解码失败，请换一张图片`)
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

  const remove = (id: string) => {
    setItems((current) => {
      const target = current.find((item) => item.id === id)
      if (target) URL.revokeObjectURL(target.url)
      return current.filter((item) => item.id !== id)
    })
  }

  const generate = async () => {
    if (items.length === 0) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const bytes = await imagesToPdf(
        items.map((item) => ({ bytes: item.bytes, kind: item.kind })),
        { pageSize, margin },
      )
      downloadBytes(bytes, 'images.pdf', 'application/pdf')
      setNotice(`已生成 images.pdf（${items.length} 页）`)
    } catch (cause) {
      setError(`生成失败：${errorText(cause)}`)
    } finally {
      setBusy(false)
    }
  }

  const totalSize = items.reduce((sum, item) => sum + item.file.size, 0)

  return (
    <section className="pdf-panel">
      <header className="pdf-head">
        <div>
          <h2 className="pdf-title">图片转 PDF</h2>
          <p className="pdf-desc">把 JPEG、PNG、WebP 按顺序排成 PDF，等比缩放，不拉伸图片。</p>
        </div>
      </header>

      <PdfDrop
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        multiple
        label="选择或拖入图片"
        hint="可一次选多张，按列表顺序排列"
        disabled={busy}
        onFiles={handleFiles}
      />

      {error && <p className="pdf-notice is-error">{error}</p>}
      {notice && <p className="pdf-notice is-ok">{notice}</p>}
      {busy && <p className="pdf-hint">正在读取图片…</p>}

      {items.length > 0 && (
        <>
          <div className="pdf-options">
            <div className="pdf-option-row">
              <span className="pdf-option-label">页面尺寸</span>
              <div className="pdf-pills" role="group" aria-label="页面尺寸">
                {PAGE_SIZES.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={`pdf-pill${pageSize === option.value ? ' is-active' : ''}`}
                    onClick={() => setPageSize(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="pdf-option-row">
              <span className="pdf-option-label">页边距</span>
              <div className="pdf-pills" role="group" aria-label="页边距">
                {MARGINS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={`pdf-pill${margin === option.value ? ' is-active' : ''}`}
                    disabled={pageSize === 'fit'}
                    onClick={() => setMargin(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              {pageSize === 'fit' && <span className="pdf-hint">跟随图片时忽略页边距</span>}
            </div>
          </div>

          <div className="pdf-summary">
            共 {items.length} 张 · {formatBytes(totalSize)}
          </div>
          <ol className="pdf-image-list">
            {items.map((item, index) => (
              <li key={item.id} className="pdf-image-item">
                <img src={item.url} alt={item.file.name} className="pdf-image-item__preview" />
                <span className="pdf-image-item__name" title={item.file.name}>
                  {item.file.name}
                </span>
                <span className="pdf-image-item__meta">
                  {item.width} × {item.height} · {formatBytes(item.file.size)}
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
                    onClick={() => remove(item.id)}
                  >
                    移除
                  </button>
                </span>
              </li>
            ))}
          </ol>

          <div className="pdf-actions">
            <button type="button" className="primary-button" disabled={busy} onClick={() => void generate()}>
              {busy ? '处理中…' : '生成并下载'}
            </button>
            <button
              type="button"
              className="ghost-button"
              disabled={busy}
              onClick={() => {
                items.forEach((item) => URL.revokeObjectURL(item.url))
                setItems([])
                setNotice('')
                setError('')
              }}
            >
              清空
            </button>
          </div>
          <p className="pdf-hint">透明图片会铺白底；WebP 会先转成 PNG 再嵌入。</p>
        </>
      )}
    </section>
  )
}
