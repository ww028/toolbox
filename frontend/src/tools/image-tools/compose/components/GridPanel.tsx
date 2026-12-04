import { useEffect, useRef, useState } from 'react'
import { downloadBlob } from '@/lib/download'
import { loadComposeImage, splitGrid, zipTiles, type ComposeImage, type GridTile } from '../utils'
import { layoutsFor } from '../layouts'
import ImagePick from './ImagePick'
import LayoutPicker from './LayoutPicker'

const PIECES = [2, 3, 4, 5, 6, 7, 8, 9]

interface TilePreview extends GridTile {
  url: string
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export default function GridPanel() {
  const [item, setItem] = useState<ComposeImage | null>(null)
  const [pieces, setPieces] = useState(9)
  const [layoutId, setLayoutId] = useState('')
  const [tiles, setTiles] = useState<TilePreview[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const itemUrlRef = useRef('')
  const tileUrlsRef = useRef<string[]>([])

  const layouts = layoutsFor(pieces)
  const layout = layouts.find((entry) => entry.id === layoutId) ?? layouts[0]
  const pieceCount = layout ? layout.counts.reduce((sum, count) => sum + count, 0) : pieces

  useEffect(() => {
    itemUrlRef.current = item?.url ?? ''
  }, [item])

  useEffect(() => {
    tileUrlsRef.current = tiles.map((tile) => tile.url)
  }, [tiles])

  useEffect(() => {
    return () => {
      if (itemUrlRef.current) URL.revokeObjectURL(itemUrlRef.current)
      tileUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [])

  const clearTiles = () => {
    tileUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
    tileUrlsRef.current = []
    setTiles([])
    setNotice('')
  }

  const pick = async (files: File[]) => {
    const file = files[0]
    if (!file) return
    setBusy(true)
    setError('')
    try {
      const next = await loadComposeImage(file)
      if (itemUrlRef.current) URL.revokeObjectURL(itemUrlRef.current)
      clearTiles()
      setItem(next)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '图片读取失败')
    } finally {
      setBusy(false)
    }
  }

  const choosePieces = (value: number) => {
    setPieces(value)
    setLayoutId('')
    setError('')
    clearTiles()
  }

  const chooseLayout = (id: string) => {
    setLayoutId(id)
    setError('')
    clearTiles()
  }

  const generate = async () => {
    if (!item || !layout) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      clearTiles()
      const next = await splitGrid(item, layout.counts)
      setTiles(next.map((tile) => ({ ...tile, url: URL.createObjectURL(tile.blob) })))
      setNotice(`已按「${layout.name}」切好 ${next.length} 张图片`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '切图失败')
    } finally {
      setBusy(false)
    }
  }

  const downloadZip = async () => {
    if (tiles.length === 0) return
    setBusy(true)
    setError('')
    try {
      const zip = await zipTiles(tiles)
      const filename = `grid-${tiles.length}.zip`
      downloadBlob(zip, filename)
      setNotice(`已打包 ${filename}`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '打包失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="ic-panel">
      <header className="ic-head">
        <div>
          <h2 className="ic-title">宫格切图</h2>
          <p className="ic-desc">
            把一张图按所选方案切成 2–9 张：每行高度等分，行内等宽切分，最后一行/列吸收余数像素，导出 PNG。
          </p>
        </div>
      </header>

      <ImagePick
        label="选择或拖入一张图片"
        hint="适合朋友圈九宫格、商品图切分"
        disabled={busy}
        onFiles={(files) => void pick(files)}
      />

      {error && <p className="ic-notice is-error">{error}</p>}
      {notice && <p className="ic-notice is-ok">{notice}</p>}
      {busy && <p className="ic-hint">正在处理…</p>}

      {item && (
        <>
          <div className="ic-summary">
            {item.file.name} · {item.width} × {item.height}
          </div>
          <div className="ic-grid-preview">
            <img src={item.url} alt={item.file.name} />
            <div className="ic-grid-lines" aria-hidden>
              {layout?.counts.map((count, row) => (
                <div key={row} className="ic-grid-lines__row">
                  {Array.from({ length: count - 1 }, (_, index) => (
                    <span
                      key={index}
                      className="ic-grid-line ic-grid-line--v"
                      style={{ left: `${((index + 1) / count) * 100}%` }}
                    />
                  ))}
                </div>
              ))}
            </div>
          </div>

          <div className="ic-option-row ic-grid-pieces">
            <span className="ic-option-label">切图份数</span>
            <div className="ic-pills" role="group" aria-label="切图份数">
              {PIECES.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={`ic-pill${pieces === value ? ' is-active' : ''}`}
                  aria-pressed={pieces === value}
                  disabled={busy}
                  onClick={() => choosePieces(value)}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>

          <LayoutPicker
            layouts={layouts}
            value={layout?.id ?? ''}
            label="切图方案"
            disabled={busy}
            onChange={chooseLayout}
          />

          <div className="ic-actions">
            <button type="button" className="primary-button" disabled={busy || !layout} onClick={() => void generate()}>
              {busy ? '处理中…' : `生成 ${pieceCount} 张`}
            </button>
            <button type="button" className="ghost-button" disabled={busy || tiles.length === 0} onClick={() => void downloadZip()}>
              下载 ZIP
            </button>
            <button type="button" className="ghost-button" disabled={busy} onClick={() => {
              if (itemUrlRef.current) URL.revokeObjectURL(itemUrlRef.current)
              clearTiles()
              setItem(null)
              setPieces(9)
              setLayoutId('')
              setError('')
            }}>
              清空
            </button>
          </div>
          {tiles.length > 0 && (
            <div className="ic-tiles">
              {tiles.map((tile) => (
                <figure key={tile.name} className="ic-tile">
                  <img src={tile.url} alt={tile.name} />
                  <figcaption>{tile.name} · {tile.width} × {tile.height} · {formatBytes(tile.blob.size)}</figcaption>
                </figure>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}
