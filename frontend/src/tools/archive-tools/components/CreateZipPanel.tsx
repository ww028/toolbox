import { useState } from 'react'
import { downloadBlob } from '@/lib/download'
import {
  createZip,
  formatBytes,
  MAX_ZIP_BYTES,
  safeEntryName,
  uniqueEntryName,
  type CompressionLevel,
} from '../utils/zip'
import ZipDrop from './ZipDrop'

interface Item {
  id: string
  file: File
  name: string
}

const LEVELS: Array<{ value: CompressionLevel; label: string; hint: string }> = [
  { value: 0, label: '存储', hint: '最快，不压缩' },
  { value: 6, label: '标准', hint: '速度与体积平衡' },
  { value: 9, label: '高压缩', hint: '体积更小，耗时更长' },
]

export default function CreateZipPanel() {
  const [items, setItems] = useState<Item[]>([])
  const [level, setLevel] = useState<CompressionLevel>(6)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const totalSize = items.reduce((sum, item) => sum + item.file.size, 0)

  const addFiles = (files: File[]) => {
    setError('')
    setNotice('')
    const used = new Set(items.map((item) => item.name))
    const next: Item[] = []
    let total = totalSize

    for (const file of files) {
      if (total + file.size > MAX_ZIP_BYTES) {
        setError(`文件总大小超过 ${formatBytes(MAX_ZIP_BYTES)}，已跳过剩余文件`)
        break
      }
      const relative = file.webkitRelativePath || file.name
      next.push({
        id: crypto.randomUUID(),
        file,
        name: uniqueEntryName(safeEntryName(relative), used),
      })
      total += file.size
    }

    if (next.length > 0) setItems((current) => [...current, ...next])
  }

  const generate = async () => {
    if (items.length === 0) return
    setBusy(true)
    setError('')
    setNotice('')
    // 让「处理中」先渲染，再执行同步压缩
    await new Promise((resolve) => window.setTimeout(resolve, 30))
    try {
      const entries: Array<{ name: string; data: Uint8Array }> = []
      for (const item of items) {
        entries.push({ name: item.name, data: new Uint8Array(await item.file.arrayBuffer()) })
      }
      const zipped = createZip(entries, level)
      downloadBlob(new Blob([zipped.buffer as ArrayBuffer], { type: 'application/zip' }), 'archive.zip')
      setNotice(`已打包 ${items.length} 个文件，ZIP ${formatBytes(zipped.length)}`)
    } catch {
      setError('打包失败，请确认文件仍然可读')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="zip-panel">
      <header className="zip-head">
        <div>
          <h2 className="zip-title">打包 ZIP</h2>
          <p className="zip-desc">选择多个文件或整个文件夹，按相对路径打包成一个 ZIP。</p>
        </div>
      </header>

      <ZipDrop
        label="选择或拖入文件"
        hint="也可以点下方「选择文件夹」保留目录结构"
        disabled={busy}
        allowFolder
        onFiles={addFiles}
      />

      {error && <p className="zip-notice is-error">{error}</p>}
      {notice && <p className="zip-notice is-ok">{notice}</p>}
      {busy && <p className="zip-hint">正在打包…</p>}

      {items.length > 0 && (
        <>
          <div className="zip-summary">
            共 {items.length} 个文件 · {formatBytes(totalSize)}
          </div>

          <div className="zip-options">
            <span className="zip-option-label">压缩方式</span>
            <div className="zip-pills" role="group" aria-label="压缩方式">
              {LEVELS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`zip-pill${level === option.value ? ' is-active' : ''}`}
                  onClick={() => setLevel(option.value)}
                  title={option.hint}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <span className="zip-hint">{LEVELS.find((option) => option.value === level)?.hint}</span>
          </div>

          <ul className="zip-entry-list">
            {items.map((item) => (
              <li key={item.id} className="zip-entry-item">
                <span className="zip-entry-name" title={item.name}>
                  {item.name}
                </span>
                <span className="zip-entry-size">{formatBytes(item.file.size)}</span>
                <button
                  type="button"
                  className="link-button link-button--danger"
                  disabled={busy}
                  onClick={() => setItems((current) => current.filter((entry) => entry.id !== item.id))}
                >
                  移除
                </button>
              </li>
            ))}
          </ul>

          <div className="zip-actions">
            <button type="button" className="primary-button" disabled={busy} onClick={() => void generate()}>
              {busy ? '处理中…' : '生成并下载 ZIP'}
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
