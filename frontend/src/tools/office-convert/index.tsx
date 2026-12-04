import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { isLocalMode } from '@/lib/repo'
import { downloadBlob } from '@/lib/download'
import { formatBytes } from '@/lib/format'
import { convertFile, type ConvertResult, type ConvertTarget } from '@/lib/api/convert'
import './style.css'

const OFFICE_EXTS = ['.doc', '.docx', '.ppt', '.pptx', '.pdf']

function extensionOf(name: string): string {
  return name.toLowerCase().match(/\.[^.]+$/)?.[0] ?? ''
}

function targetFor(name: string): ConvertTarget | null {
  const ext = extensionOf(name)
  if (ext === '.pdf') return 'docx'
  if (ext === '.doc' || ext === '.docx' || ext === '.ppt' || ext === '.pptx') return 'pdf'
  return null
}

function sourceLabel(name: string): string {
  const ext = extensionOf(name)
  if (ext === '.pdf') return 'PDF'
  if (ext === '.doc' || ext === '.docx') return 'Word'
  if (ext === '.ppt' || ext === '.pptx') return 'PPT'
  return '文件'
}

function targetLabel(target: ConvertTarget): string {
  return target === 'pdf' ? 'PDF' : 'Word (.docx)'
}

export default function OfficeConvertPage() {
  return (
    <section className="page page--wide">
      <header className="page-header">
        <div>
          <h1 className="page__title">Office 转换</h1>
          <p className="page__subtitle">
            Word / PPT 转 PDF，文本型 PDF 转 Word；文件只在服务器内处理，转换完成后不保留。
          </p>
        </div>
      </header>
      {isLocalMode ? <LocalNotice /> : <ConvertWorkspace />}
    </section>
  )
}

function LocalNotice() {
  return (
    <div className="office-local">
      <h2 className="office-local__title">需要服务器版</h2>
      <p className="office-local__text">
        Office 转换依赖服务器上的排版引擎，纯前端版没有可靠的 Word / PPT 渲染能力。
      </p>
      <p className="office-local__text">
        使用部署后的服务器版并登录，即可转换 Word、PPT 与文本型 PDF。
      </p>
      <Link to="/" className="link-button">
        返回首页 →
      </Link>
    </div>
  )
}

function ConvertWorkspace() {
  const [file, setFile] = useState<File | null>(null)
  const [converting, setConverting] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [result, setResult] = useState<ConvertResult | null>(null)
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const target = file ? targetFor(file.name) : null

  const selectFile = (next: File | null) => {
    setFile(next)
    setResult(null)
    setError('')
    setProgress(0)
    if (next && !targetFor(next.name)) {
      setError('仅支持 .doc / .docx / .ppt / .pptx / .pdf 文件')
    }
  }

  const resetInput = () => {
    if (inputRef.current) inputRef.current.value = ''
  }

  const runConvert = async () => {
    if (!file || !target || converting) return
    setConverting(true)
    setProgress(0)
    setError('')
    setResult(null)
    try {
      const output = await convertFile(file, target, setProgress)
      setResult(output)
      setFile(null)
      resetInput()
    } catch (err) {
      setError(err instanceof Error ? err.message : '转换失败，请稍后重试')
    } finally {
      setConverting(false)
      setProgress(0)
    }
  }

  const reset = () => {
    setFile(null)
    setResult(null)
    setError('')
    setProgress(0)
    resetInput()
  }

  return (
    <>
      <section
        className="office-panel"
        onDragOver={(event) => {
          event.preventDefault()
          if (!converting) setDragging(true)
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
        }}
        onDrop={(event) => {
          event.preventDefault()
          setDragging(false)
          if (converting) return
          const dropped = event.dataTransfer.files?.[0]
          if (dropped) selectFile(dropped)
        }}
      >
        <div
          className={`office-drop${dragging ? ' is-dragging' : ''}${converting ? ' is-busy' : ''}`}
          onClick={() => {
            if (!converting) inputRef.current?.click()
          }}
        >
          {file ? (
            <>
              <div className="office-drop__name">{file.name}</div>
              <div className="office-drop__hint">{formatBytes(file.size)} · 可在下方重新选择，或拖入新文件</div>
            </>
          ) : (
            <>
              <div className="office-drop__name">选择 Word、PPT 或 PDF 文件</div>
              <div className="office-drop__hint">单文件上限以服务器配置为准（默认 50 MB）</div>
            </>
          )}
          <input
            ref={inputRef}
            className="office-drop__input"
            type="file"
            accept={OFFICE_EXTS.join(',')}
            aria-label="选择要转换的文件"
            disabled={converting}
            onChange={(event) => {
              const selected = event.target.files?.[0] ?? null
              if (selected) selectFile(selected)
            }}
          />
          <button type="button" className="ghost-button office-drop__trigger" disabled={converting}>
            选择文件
          </button>
        </div>

        {file && target && (
          <div className="office-direction">
            <span className="office-format">{sourceLabel(file.name)}</span>
            <span className="office-arrow">→</span>
            <span className="office-format office-format--target">{targetLabel(target)}</span>
            <span className="office-direction__hint">
              {target === 'pdf'
                ? '转换为固定版式 PDF，适合发送与归档。'
                : '按段落与表格重建 Word；复杂分栏、浮动对象和公式可能需要人工调整。'}
            </span>
          </div>
        )}

        <div className="office-actions">
          <button
            type="button"
            className="primary-button"
            disabled={!file || !target || converting}
            onClick={() => void runConvert()}
          >
            {converting ? (progress < 100 ? `上传中 ${progress}%` : '正在转换…') : '开始转换'}
          </button>
          {(file || result) && !converting && (
            <button type="button" className="ghost-button" onClick={reset}>
              取消选择
            </button>
          )}
        </div>

        {converting && (
          <div className="office-progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: `${Math.max(progress, 6)}%` }} />
          </div>
        )}
        {converting && <p className="office-hint">复杂文档可能需要几十秒，请不要重复点击。</p>}
        {error && <p className="notice notice--warn">{error}</p>}

        <p className="office-warning">
          PDF 转 Word 只支持带文字层的 PDF；扫描件会提示需要 OCR。转换结果不保证与原始排版完全一致。
        </p>
      </section>

      {result && (
        <section className="office-result">
          <div className="office-result__head">
            <h2 className="office-result__title">转换完成</h2>
            <span className="office-result__size">{formatBytes(result.blob.size)}</span>
          </div>
          <div className="office-result__name">{result.filename}</div>
          {result.fallback && (
            <p className="office-result__note">
              这份 PDF 的版式较复杂，已按文本段落重建 Word；表格与分栏可能需要人工调整。
            </p>
          )}
          <div className="office-result__actions">
            <button type="button" className="primary-button" onClick={() => downloadBlob(result.blob, result.filename)}>
              下载 {result.filename}
            </button>
            <button type="button" className="ghost-button" onClick={reset}>
              再转一个
            </button>
          </div>
        </section>
      )}
    </>
  )
}
