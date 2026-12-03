import { useState } from 'react'
import { downloadBlob } from '@/lib/download'
import {
  baseName,
  createZip,
  formatBytes,
  MAX_ZIP_BYTES,
  readZip,
  type ZipEntry,
} from '../utils/zip'
import ZipDrop from './ZipDrop'

export default function ExtractZipPanel() {
  const [entries, setEntries] = useState<ZipEntry[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [fileName, setFileName] = useState('')
  const [skipped, setSkipped] = useState(0)
  const [totalSize, setTotalSize] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const handleFiles = async (files: File[]) => {
    const file = files[0]
    if (!file) return
    if (file.size > MAX_ZIP_BYTES) {
      setError(`ZIP 超过 ${formatBytes(MAX_ZIP_BYTES)}，请换一个小一点的文件`)
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    await new Promise((resolve) => window.setTimeout(resolve, 30))
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const result = readZip(bytes)
      if (result.error) {
        setEntries([])
        setSelected(new Set())
        setFileName('')
        setSkipped(0)
        setTotalSize(0)
        setError(result.error)
        return
      }
      setEntries(result.entries)
      setSelected(new Set(result.entries.map((entry) => entry.name)))
      setFileName(file.name)
      setSkipped(result.skipped)
      setTotalSize(result.totalSize)
      setNotice(`已读取 ${result.entries.length} 个文件`)
    } catch {
      setError('读取 ZIP 失败')
    } finally {
      setBusy(false)
    }
  }

  const toggle = (name: string) => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  const downloadEntry = (entry: ZipEntry) => {
    downloadBlob(new Blob([entry.data.buffer as ArrayBuffer]), baseName(entry.name))
  }

  const repack = async () => {
    const chosen = entries.filter((entry) => selected.has(entry.name))
    if (chosen.length === 0) return
    setBusy(true)
    setError('')
    setNotice('')
    await new Promise((resolve) => window.setTimeout(resolve, 30))
    try {
      const zipped = createZip(
        chosen.map((entry) => ({ name: entry.name, data: entry.data })),
        0,
      )
      downloadBlob(new Blob([zipped.buffer as ArrayBuffer], { type: 'application/zip' }), 'selected.zip')
      setNotice(`已重新打包 ${chosen.length} 个文件`)
    } catch {
      setError('重新打包失败')
    } finally {
      setBusy(false)
    }
  }

  const clear = () => {
    setEntries([])
    setSelected(new Set())
    setFileName('')
    setSkipped(0)
    setTotalSize(0)
    setError('')
    setNotice('')
  }

  return (
    <section className="zip-panel">
      <header className="zip-head">
        <div>
          <h2 className="zip-title">解压 ZIP</h2>
          <p className="zip-desc">打开 ZIP 查看条目，逐个下载，或把选中文件重新打包。</p>
        </div>
      </header>

      <ZipDrop
        accept=".zip,application/zip"
        label="选择或拖入一个 ZIP"
        hint="浏览器不能直接写入本地文件夹，提供逐个下载与重新打包"
        disabled={busy}
        onFiles={handleFiles}
      />

      {error && <p className="zip-notice is-error">{error}</p>}
      {notice && <p className="zip-notice is-ok">{notice}</p>}
      {busy && <p className="zip-hint">正在解压…</p>}
      {skipped > 0 && (
        <p className="zip-notice">
          已跳过 {skipped} 个目录、超大或超额条目（单条上限 50 MB，最多 5000 条）。
        </p>
      )}

      {entries.length > 0 && (
        <>
          <div className="zip-summary">
            <span>{fileName}</span>
            <span>
              {entries.length} 个文件 · 解压后 {formatBytes(totalSize)}
            </span>
          </div>

          <div className="zip-toolbar">
            <span className="zip-hint">已选 {selected.size} 个</span>
            <button
              type="button"
              className="ghost-button"
              disabled={busy}
              onClick={() => setSelected(new Set(entries.map((entry) => entry.name)))}
            >
              全选
            </button>
            <button
              type="button"
              className="ghost-button"
              disabled={busy || selected.size === 0}
              onClick={() => setSelected(new Set())}
            >
              取消选择
            </button>
          </div>

          <ul className="zip-entry-list zip-entry-list--extract">
            {entries.map((entry) => (
              <li key={entry.name} className="zip-entry-item">
                <label className="zip-entry-check">
                  <input
                    type="checkbox"
                    checked={selected.has(entry.name)}
                    onChange={() => toggle(entry.name)}
                  />
                  <span className="zip-entry-name" title={entry.name}>
                    {entry.name}
                  </span>
                </label>
                <span className="zip-entry-size">{formatBytes(entry.size)}</span>
                <button type="button" className="ghost-button" onClick={() => downloadEntry(entry)}>
                  下载
                </button>
              </li>
            ))}
          </ul>

          <div className="zip-actions">
            <button
              type="button"
              className="primary-button"
              disabled={busy || selected.size === 0}
              onClick={() => void repack()}
            >
              {busy ? '处理中…' : `重新打包选中（${selected.size}）`}
            </button>
            <button type="button" className="ghost-button" disabled={busy} onClick={clear}>
              清空
            </button>
          </div>
          <p className="zip-hint">
            重新打包使用「存储」模式，不再二次压缩；文件名与目录结构会保留。
          </p>
        </>
      )}

      {fileName && entries.length === 0 && !error && (
        <p className="zip-empty">这个 ZIP 是空的，或所有条目都被跳过了。</p>
      )}
    </section>
  )
}
