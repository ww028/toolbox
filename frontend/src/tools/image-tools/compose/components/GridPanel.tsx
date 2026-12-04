import { useEffect, useRef, useState } from 'react'
import { downloadBlob } from '@/lib/download'
import { loadComposeImage, splitNineGrid, zipTiles, type ComposeImage, type GridTile } from '../utils'
import ImagePick from './ImagePick'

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
  const [tiles, setTiles] = useState<TilePreview[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const itemUrlRef = useRef('')
  const tileUrlsRef = useRef<string[]>([])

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

  const pick = async (files: File[]) => {
    const file = files[0]
    if (!file) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const next = await loadComposeImage(file)
      if (itemUrlRef.current) URL.revokeObjectURL(itemUrlRef.current)
      tileUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
      setTiles([])
      setItem(next)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '图片读取失败')
    } finally {
      setBusy(false)
    }
  }

  const generate = async () => {
    if (!item) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      tileUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
      const next = await splitNineGrid(item)
      setTiles(next.map((tile) => ({ ...tile, url: URL.createObjectURL(tile.blob) })))
      setNotice('已切好 9 张图片')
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
      downloadBlob(zip, 'nine-grid.zip')
      setNotice('已打包 nine-grid.zip')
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
          <h2 className="ic-title">九宫格切图</h2>
          <p className="ic-desc">把一张图按 3×3 等分，最后一行/列吸收余数像素，导出 9 张 PNG。</p>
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
            <span className="ic-grid-line ic-grid-line--v1" />
            <span className="ic-grid-line ic-grid-line--v2" />
            <span className="ic-grid-line ic-grid-line--h1" />
            <span className="ic-grid-line ic-grid-line--h2" />
          </div>
          <div className="ic-actions">
            <button type="button" className="primary-button" disabled={busy} onClick={() => void generate()}>
              {busy ? '处理中…' : '生成 9 张'}
            </button>
            <button type="button" className="ghost-button" disabled={busy || tiles.length === 0} onClick={() => void downloadZip()}>
              下载 ZIP
            </button>
            <button type="button" className="ghost-button" disabled={busy} onClick={() => {
              if (itemUrlRef.current) URL.revokeObjectURL(itemUrlRef.current)
              tileUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
              setItem(null)
              setTiles([])
              setNotice('')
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
