import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { downloadBlob } from '@/lib/download'
import { composeCollage, loadComposeImage, type ComposeImage } from '../utils'
import { layoutsFor } from '../layouts'
import ImagePick from './ImagePick'

const GAPS = [0, 8, 16, 24]
const SIZES = [512, 1024, 1536]

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export default function GridMakePanel() {
  const [items, setItems] = useState<ComposeImage[]>([])
  const [layoutId, setLayoutId] = useState('')
  const [cellSize, setCellSize] = useState('1024')
  const [gap, setGap] = useState(16)
  const [background, setBackground] = useState('#ffffff')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [result, setResult] = useState<{ url: string; width: number; height: number; size: number; blob: Blob } | null>(null)
  const [draggingId, setDraggingId] = useState('')
  const [overId, setOverId] = useState('')
  const dragRef = useRef<{ id: string; x: number; y: number; pointerId: number; moved: boolean } | null>(null)
  const overRef = useRef('')
  const urlsRef = useRef<string[]>([])
  const resultRef = useRef('')

  const layouts = layoutsFor(items.length)
  const layout = layouts.find((item) => item.id === layoutId) ?? layouts[0]

  useEffect(() => {
    urlsRef.current = items.map((item) => item.url)
  }, [items])

  useEffect(() => {
    resultRef.current = result?.url ?? ''
  }, [result])

  useEffect(() => {
    return () => {
      urlsRef.current.forEach((url) => URL.revokeObjectURL(url))
      if (resultRef.current) URL.revokeObjectURL(resultRef.current)
    }
  }, [])

  function resetResult() {
    if (resultRef.current) {
      URL.revokeObjectURL(resultRef.current)
      resultRef.current = ''
    }
    setResult(null)
  }

  const addFiles = async (files: File[]) => {
    if (items.length >= 9) {
      setError('多图拼图最多 9 张图片，请先移除再添加')
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const remaining = 9 - items.length
      const accepted = files.slice(0, remaining)
      if (files.length > remaining) {
        setError(`一次最多 9 张，已忽略多余的 ${files.length - remaining} 张`)
      }
      const next: ComposeImage[] = []
      for (const file of accepted) {
        try {
          next.push(await loadComposeImage(file))
        } catch {
          setError(`「${file.name}」读取失败，已跳过`)
        }
      }
      if (next.length > 0) {
        setItems((current) => [...current, ...next])
        resetResult()
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '图片读取失败')
    } finally {
      setBusy(false)
    }
  }

  const remove = (id: string) => {
    setItems((current) => {
      const target = current.find((item) => item.id === id)
      if (target) URL.revokeObjectURL(target.url)
      return current.filter((item) => item.id !== id)
    })
    resetResult()
  }

  const reorder = (fromId: string, toId: string) => {
    const from = items.findIndex((item) => item.id === fromId)
    const to = items.findIndex((item) => item.id === toId)
    if (from < 0 || to < 0 || from === to) return
    setItems((current) => {
      const next = [...current]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
    resetResult()
  }

  const dragStart = (event: ReactPointerEvent<HTMLDivElement>, item: ComposeImage) => {
    if (busy || (event.pointerType === 'mouse' && event.button !== 0)) return
    dragRef.current = { id: item.id, x: event.clientX, y: event.clientY, pointerId: event.pointerId, moved: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const dragMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const session = dragRef.current
    if (!session || session.pointerId !== event.pointerId) return
    if (!session.moved) {
      if (Math.hypot(event.clientX - session.x, event.clientY - session.y) < 6) return
      session.moved = true
      setDraggingId(session.id)
    }
    const target = document.elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('[data-image-id]')?.dataset.imageId ?? ''
    const next = target && target !== session.id ? target : ''
    if (next !== overRef.current) {
      overRef.current = next
      setOverId(next)
    }
  }

  const dragEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const session = dragRef.current
    if (!session || session.pointerId !== event.pointerId) return
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    const target = overRef.current
    overRef.current = ''
    setDraggingId('')
    setOverId('')
    if (session.moved && target) reorder(session.id, target)
  }

  const generate = async () => {
    if (!layout) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const next = await composeCollage(items, layout.counts, Number(cellSize), gap, background)
      if (resultRef.current) URL.revokeObjectURL(resultRef.current)
      const url = URL.createObjectURL(next.blob)
      resultRef.current = url
      setResult({ url, width: next.width, height: next.height, size: next.blob.size, blob: next.blob })
      setNotice(`已按「${layout.name}」生成`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '生成失败')
    } finally {
      setBusy(false)
    }
  }

  const clearAll = () => {
    items.forEach((item) => URL.revokeObjectURL(item.url))
    setItems([])
    setLayoutId('')
    resetResult()
    setError('')
    setNotice('')
  }

  return (
    <section className="ic-panel">
      <header className="ic-head">
        <div>
          <h2 className="ic-title">多图拼图</h2>
          <p className="ic-desc">
            选择 2–9 张图片，再挑一个拼接方案。每张图按目标格子居中裁剪，不拉伸；九宫格只是其中一种方案。
          </p>
        </div>
      </header>

      <ImagePick
        multiple
        label="选择 2–9 张图片"
        hint="按选择顺序从左到右、从上到下填入方案"
        disabled={busy || items.length >= 9}
        onFiles={(files) => void addFiles(files)}
      />

      {error && <p className="ic-notice is-error">{error}</p>}
      {notice && <p className="ic-notice is-ok">{notice}</p>}
      {busy && <p className="ic-hint">正在处理…</p>}

      {items.length > 0 && (
        <>
          <div className="ic-summary">
            已选择 {items.length} / 9 张
            {items.length > 1 && <span className="ic-summary__hint">拖动图片可调整顺序</span>}
          </div>
          <div className="ic-make-grid" aria-label="按当前拼接方案预览已选图片">
            {(layout ? layout.counts : [items.length]).map((count, row) => {
              const start = (layout ? layout.counts : [items.length])
                .slice(0, row)
                .reduce((sum, value) => sum + value, 0)
              const cols = layout ? Math.max(...layout.counts) : count
              const gapRatio = gap / Number(cellSize || 1)
              const rowWidth = cols + (cols - 1) * gapRatio
              return (
                <div key={row} className="ic-make-row">
                  {items.slice(start, start + count).map((item, column) => (
                    <div
                      key={item.id}
                      className={`ic-make-cell has-image${draggingId === item.id ? ' is-dragging' : ''}${overId === item.id ? ' is-drop-target' : ''}`}
                      style={{ aspectRatio: rowWidth / count }}
                      data-image-id={item.id}
                      onPointerDown={(event) => dragStart(event, item)}
                      onPointerMove={dragMove}
                      onPointerUp={dragEnd}
                      onPointerCancel={dragEnd}
                    >
                      <img src={item.url} alt={item.file.name} draggable={false} />
                      <span className="ic-make-cell__no">{start + column + 1}</span>
                      <button
                        type="button"
                        className="ic-make-cell__remove"
                        aria-label={`移除第 ${start + column + 1} 格`}
                        disabled={busy}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={() => remove(item.id)}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )
            })}
          </div>

          {items.length === 1 && (
            <p className="ic-hint">再选择 1 张图片，就能从 2 张图的拼接方案开始选择。</p>
          )}

          {layouts.length > 0 && layout && (
            <div className="ic-layout-section">
              <span className="ic-option-label">拼接方案</span>
              <div className="ic-layouts" role="group" aria-label="拼接方案">
                {layouts.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className={`ic-layout${layout.id === option.id ? ' is-active' : ''}`}
                    aria-pressed={layout.id === option.id}
                    disabled={busy}
                    onClick={() => { setLayoutId(option.id); resetResult() }}
                  >
                    <span className="ic-layout__preview" aria-hidden>
                      {option.counts.map((count, row) => (
                        <span key={row} className="ic-layout__row">
                          {Array.from({ length: count }, (_, column) => <i key={column} />)}
                        </span>
                      ))}
                    </span>
                    <span className="ic-layout__name">{option.name}</span>
                    <span className="ic-layout__count">{option.counts.join(' + ')}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="ic-options">
            <div className="ic-option-row">
              <span className="ic-option-label">格子边长</span>
              <div className="ic-pills" role="group" aria-label="格子边长">
                {SIZES.map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={`ic-pill${Number(cellSize) === value ? ' is-active' : ''}`}
                    onClick={() => { setCellSize(String(value)); resetResult() }}
                  >
                    {value}
                  </button>
                ))}
              </div>
              <input
                className="ic-input"
                type="number"
                min={64}
                max={2048}
                value={cellSize}
                aria-label="自定义格子边长"
                onChange={(event) => { setCellSize(event.target.value); resetResult() }}
              />
            </div>
            <div className="ic-option-row">
              <span className="ic-option-label">间距</span>
              <div className="ic-pills" role="group" aria-label="间距">
                {GAPS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={`ic-pill${gap === value ? ' is-active' : ''}`}
                    onClick={() => { setGap(value); resetResult() }}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </div>
            <div className="ic-option-row">
              <label className="ic-option-label" htmlFor="ic-grid-bg">背景色</label>
              <input
                id="ic-grid-bg"
                type="color"
                value={background}
                onChange={(event) => { setBackground(event.target.value); resetResult() }}
              />
              <span className="ic-hint">裁剪后的边角与格子间距使用这个颜色</span>
            </div>
          </div>

          <div className="ic-actions">
            <button type="button" className="primary-button" disabled={busy || items.length < 2 || !layout} onClick={() => void generate()}>
              {busy ? '处理中…' : '生成拼图'}
            </button>
            <button type="button" className="ghost-button" disabled={busy} onClick={clearAll}>
              清空
            </button>
          </div>

          {result && (
            <div className="ic-result">
              <img src={result.url} alt="拼图预览" />
              <div className="ic-result__meta">
                {result.width} × {result.height} px · {formatBytes(result.size)}
                <button type="button" className="ghost-button" onClick={() => downloadBlob(result.blob, 'collage.png')}>
                  下载 PNG
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
