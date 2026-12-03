import { useEffect, useRef, useState } from 'react'
import { HASH_ALGORITHMS, hashBytes, hashText, type HashResults } from '../utils/hash'
import CopyButton from './CopyButton'

type Mode = 'text' | 'file'

const MAX_FILE_BYTES = 200 * 1024 * 1024

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export default function HashTool() {
  const [mode, setMode] = useState<Mode>('text')
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [results, setResults] = useState<HashResults | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sequence = useRef(0)

  useEffect(() => {
    if (mode !== 'text') return
    if (!text) {
      setResults(null)
      setError('')
      return
    }
    const seq = ++sequence.current
    setBusy(true)
    const timer = window.setTimeout(async () => {
      try {
        if (!crypto.subtle) throw new Error('unsupported')
        const next = await hashText(text)
        if (seq === sequence.current) {
          setResults(next)
          setError('')
        }
      } catch {
        if (seq === sequence.current) setError('当前浏览器不支持 Web Crypto，无法计算 SHA 系列')
      } finally {
        if (seq === sequence.current) setBusy(false)
      }
    }, 300)
    return () => window.clearTimeout(timer)
  }, [mode, text])

  const handleFile = async (nextFile: File) => {
    if (nextFile.size > MAX_FILE_BYTES) {
      setError(`文件超过 ${formatSize(MAX_FILE_BYTES)}，请换一个小一点的文件`)
      setFile(null)
      setResults(null)
      return
    }
    const seq = ++sequence.current
    setFile(nextFile)
    setBusy(true)
    setError('')
    try {
      const buffer = await nextFile.arrayBuffer()
      const next = await hashBytes(new Uint8Array(buffer))
      if (seq === sequence.current) setResults(next)
    } catch {
      if (seq === sequence.current) setError('读取文件失败')
    } finally {
      if (seq === sequence.current) setBusy(false)
    }
  }

  return (
    <section className="tt-panel">
      <header className="tt-head">
        <div>
          <h2 className="tt-title">Hash 计算</h2>
          <p className="tt-desc">一次算出 MD5 与 SHA 系列摘要，支持文本和文件。</p>
        </div>
        <div className="tt-pills" role="tablist" aria-label="输入类型">
          {(
            [
              ['text', '文本'],
              ['file', '文件'],
            ] as Array<[Mode, string]>
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              className={`tt-pill${mode === value ? ' is-active' : ''}`}
              onClick={() => {
                setMode(value)
                setResults(null)
                setError('')
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {mode === 'text' ? (
        <label className="tt-field">
          <span className="tt-label">文本</span>
          <textarea
            className="tt-textarea"
            value={text}
            onChange={(event) => setText(event.target.value)}
            spellCheck={false}
            placeholder="输入要计算摘要的文本"
          />
        </label>
      ) : (
        <div className="tt-file-row">
          <label className="ghost-button tt-file-button">
            选择文件
            <input
              type="file"
              className="tt-file-native"
              onChange={(event) => {
                const next = event.target.files?.[0]
                if (next) void handleFile(next)
              }}
            />
          </label>
          <span className="tt-hint">
            {file ? `${file.name} · ${formatSize(file.size)}` : `最大 ${formatSize(MAX_FILE_BYTES)}`}
          </span>
        </div>
      )}

      {error && <p className="tt-notice is-error">{error}</p>}
      {busy && <p className="tt-hint">正在计算…</p>}

      <div className="tt-hash-table">
        {HASH_ALGORITHMS.map((algorithm) => (
          <div key={algorithm} className="tt-hash-row">
            <span className="tt-hash-name">{algorithm}</span>
            <code className="tt-hash-value">{results?.[algorithm] ?? '—'}</code>
            <CopyButton text={results?.[algorithm] ?? ''} />
          </div>
        ))}
      </div>
      <p className="tt-hint">SHA 系列使用浏览器原生 Web Crypto；MD5 仅用于兼容旧系统，不适合安全场景。</p>
    </section>
  )
}
