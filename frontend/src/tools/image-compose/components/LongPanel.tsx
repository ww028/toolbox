import { useEffect, useRef, useState } from 'react'
import { downloadBlob } from '@/lib/download'
import {
  composeLongImage,
  ensureImageCount,
  loadComposeImage,
  type ComposeImage,
  type Direction,
} from '../utils'
import ImagePick from './ImagePick'

const GAPS = [0, 8, 16, 24, 40]

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export default function LongPanel() {
  const [items, setItems] = useState<ComposeImage[]>([])
  const [direction, setDirection] = useState<Direction>('vertical')
  const [target, setTarget] = useState('1080')
  const [gap, setGap] = useState(16)
  const [background, setBackground] = useState('#ffffff')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ url: string; width: number; height: number; size: number; blob: Blob } | null>(null)
  const urlsRef = useRef<string[]>([])
  const resultRef = useRef<string>('')

  function resetResult() {
    if (resultRef.current) {
      URL.revokeObjectURL(resultRef.current)
      resultRef.current = ''
    }
    setResult(null)
  }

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

  const addFiles = async (files: File[]) => {
    setError('')
    setBusy(true)
    try {
      ensureImageCount(items.length + files.length)
      const next: ComposeImage[] = []
      for (const file of files) {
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

  const move = (index: number, delta: -1 | 1) => {
    setItems((current) => {
      const target = index + delta
      if (target < 0 || target >= current.length) return current
      const next = [...current]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
    resetResult()
  }

  const remove = (id: string) => {
    setItems((current) => {
      const target = current.find((item) => item.id === id)
      if (target) URL.revokeObjectURL(target.url)
      return current.filter((item) => item.id !== id)
    })
    resetResult()
  }

  const generate = async () => {
    setBusy(true)
    setError('')
    try {
      const next = await composeLongImage(
        items,
        direction,
        Number(target),
        gap,
        background,
      )
      if (resultRef.current) URL.revokeObjectURL(resultRef.current)
      const url = URL.createObjectURL(next.blob)
      resultRef.current = url
      setResult({ url, width: next.width, height: next.height, size: next.blob.size, blob: next.blob })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '拼接失败')
    } finally {
      setBusy(false)
    }
  }

  const targetLabel = direction === 'vertical' ? '统一宽度（px）' : '统一高度（px）'

  return (
    <section className="ic-panel">
      <header className="ic-head">
        <div>
          <h2 className="ic-title">长图拼接</h2>
          <p className="ic-desc">把多张图片按顺序拼成一张长图，统一宽度或高度，不拉伸。</p>
        </div>
      </header>

      <ImagePick
        multiple
        label="选择或拖入多张图片"
        hint="按列表顺序拼接，可上移/下移调整"
        disabled={busy}
        onFiles={addFiles}
      />

      {error && <p className="ic-notice is-error">{error}</p>}
      {busy && <p className="ic-hint">正在处理…</p>}

      {items.length > 0 && (
        <>
          <div className="ic-summary">共 {items.length} 张图片</div>
          <ol className="ic-list">
            {items.map((item, index) => (
              <li key={item.id} className="ic-item">
                <img src={item.url} alt={item.file.name} />
                <span className="ic-item__name" title={item.file.name}>{item.file.name}</span>
                <span className="ic-item__meta">{item.width} × {item.height}</span>
                <span className="ic-item__actions">
                  <button type="button" className="ghost-button" disabled={busy || index === 0} onClick={() => move(index, -1)}>上移</button>
                  <button type="button" className="ghost-button" disabled={busy || index === items.length - 1} onClick={() => move(index, 1)}>下移</button>
                  <button type="button" className="link-button link-button--danger" disabled={busy} onClick={() => remove(item.id)}>移除</button>
                </span>
              </li>
            ))}
          </ol>

          <div className="ic-options">
            <div className="ic-option-row">
              <span className="ic-option-label">拼接方向</span>
              <div className="ic-pills" role="group" aria-label="拼接方向">
                <button type="button" className={`ic-pill${direction === 'vertical' ? ' is-active' : ''}`} onClick={() => { setDirection('vertical'); resetResult() }}>纵向</button>
                <button type="button" className={`ic-pill${direction === 'horizontal' ? ' is-active' : ''}`} onClick={() => { setDirection('horizontal'); resetResult() }}>横向</button>
              </div>
            </div>
            <div className="ic-option-row">
              <label className="ic-option-label" htmlFor="ic-target">{targetLabel}</label>
              <input id="ic-target" className="ic-input" type="number" min="1" value={target} onChange={(event) => { setTarget(event.target.value); resetResult() }} />
            </div>
            <div className="ic-option-row">
              <span className="ic-option-label">间距</span>
              <div className="ic-pills" role="group" aria-label="间距">
                {GAPS.map((value) => (
                  <button key={value} type="button" className={`ic-pill${gap === value ? ' is-active' : ''}`} onClick={() => { setGap(value); resetResult() }}>{value}</button>
                ))}
              </div>
            </div>
            <div className="ic-option-row">
              <label className="ic-option-label" htmlFor="ic-bg">背景色</label>
              <input id="ic-bg" type="color" value={background} onChange={(event) => { setBackground(event.target.value); resetResult() }} />
            </div>
          </div>

          <div className="ic-actions">
            <button type="button" className="primary-button" disabled={busy} onClick={() => void generate()}>
              {busy ? '处理中…' : '生成长图'}
            </button>
            <button type="button" className="ghost-button" disabled={busy} onClick={() => {
              items.forEach((item) => URL.revokeObjectURL(item.url))
              setItems([])
              resetResult()
              setError('')
            }}>清空</button>
          </div>

          {result && (
            <div className="ic-result">
              <img src={result.url} alt="长图预览" />
              <div className="ic-result__meta">
                {result.width} × {result.height} px · {formatBytes(result.size)}
                <button type="button" className="ghost-button" onClick={() => downloadBlob(result.blob, 'long-image.png')}>
                  下载
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
