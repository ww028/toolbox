import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { isLocalMode } from '@/lib/repo'
import { copyText } from '@/lib/clipboard'
import { formatBytes } from '@/lib/format'
import {
  deleteTransfer,
  listTransfers,
  transferAbsoluteUrl,
  uploadTransfer,
  type TransferExpiry,
  type TransferItem,
} from '@/lib/api/transfer'
import './style.css'

const EXPIRY_OPTIONS: Array<{ value: TransferExpiry; label: string; hint: string }> = [
  { value: '1h', label: '1 小时', hint: '适合临时发给同事，过期后链接立即失效。' },
  { value: '1d', label: '1 天', hint: '默认有效期，覆盖一天内的跨时区协作。' },
  { value: '7d', label: '7 天', hint: '适合稍长期的分发，文件会在服务器上保留更久。' },
]

function formatDateTime(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString('zh-CN', { hour12: false })
}

function remainingText(expiresAt: string): string {
  const ms = new Date(expiresAt).getTime() - Date.now()
  if (!Number.isFinite(ms) || ms <= 0) return '已过期'
  const hours = Math.ceil(ms / 3_600_000)
  if (hours < 24) return `剩余 ${hours} 小时`
  return `剩余 ${Math.ceil(hours / 24)} 天`
}

export default function FileTransferPage() {
  return (
    <section className="page page--wide">
      <header className="page-header">
        <div>
          <h1 className="page__title">文件中转站</h1>
          <p className="page__subtitle">
            上传文件生成短期公开链接与二维码，到期自动失效；文件存放在服务器，不进入数据库。
          </p>
        </div>
      </header>
      {isLocalMode ? <LocalNotice /> : <TransferWorkspace />}
    </section>
  )
}

function LocalNotice() {
  return (
    <div className="transfer-local">
      <h2 className="transfer-local__title">需要服务器版</h2>
      <p className="transfer-local__text">
        纯前端版的数据只保存在当前浏览器，没有可公开访问的存储，因此无法生成分享链接。
      </p>
      <p className="transfer-local__text">
        使用部署后的服务器版并登录，即可上传文件、生成 1 小时 / 1 天 / 7 天有效的链接。
      </p>
      <Link to="/" className="link-button">
        返回首页 →
      </Link>
    </div>
  )
}

function TransferWorkspace() {
  const [expiry, setExpiry] = useState<TransferExpiry>('1d')
  const [file, setFile] = useState<File | null>(null)
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [result, setResult] = useState<TransferItem | null>(null)
  const [copied, setCopied] = useState('')
  const [items, setItems] = useState<TransferItem[]>([])
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<TransferItem | null>(null)
  const [deleting, setDeleting] = useState(false)

  const qrRef = useRef<HTMLCanvasElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const loadList = useCallback(async () => {
    setListLoading(true)
    setListError('')
    try {
      setItems(await listTransfers())
    } catch (err) {
      setListError(err instanceof Error ? err.message : '加载上传记录失败')
    } finally {
      setListLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadList()
  }, [loadList])

  // 二维码只画在内存中的 canvas 上，不额外上传或下载图片
  useEffect(() => {
    const canvas = qrRef.current
    if (!canvas || !result) return
    let cancelled = false
    const url = transferAbsoluteUrl(result.path)
    void import('qrcode')
      .then(({ default: QRCode }) => {
        if (!cancelled) return QRCode.toCanvas(canvas, url, { width: 156, margin: 1 })
        return undefined
      })
      .catch(() => {
        // 二维码生成失败不影响复制链接与下载
      })
    return () => {
      cancelled = true
    }
  }, [result])

  const pickFile = (next: File | null) => {
    setFile(next)
    setResult(null)
    setError('')
  }

  const handleUpload = async () => {
    if (!file || uploading) return
    setUploading(true)
    setProgress(0)
    setError('')
    try {
      const item = await uploadTransfer(file, expiry, setProgress)
      setResult(item)
      setFile(null)
      // 上传成功后清空原生输入，便于再次选择同一个文件
      if (inputRef.current) inputRef.current.value = ''
      void loadList()
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传失败，请稍后重试')
    } finally {
      setUploading(false)
      setProgress(0)
    }
  }

  const copyLink = async (item: TransferItem) => {
    const ok = await copyText(transferAbsoluteUrl(item.path))
    setCopied(ok ? item.token : `${item.token}:failed`)
    if (!ok) setError('复制失败，请手动选中链接复制')
    window.setTimeout(() => setCopied(''), 1800)
  }

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      await deleteTransfer(deleteTarget.id)
      setItems((prev) => prev.filter((item) => item.id !== deleteTarget.id))
      if (result?.id === deleteTarget.id) setResult(null)
      setDeleteTarget(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败，请稍后重试')
    } finally {
      setDeleting(false)
    }
  }

  const currentExpiry = EXPIRY_OPTIONS.find((option) => option.value === expiry) ?? EXPIRY_OPTIONS[1]

  return (
    <>
      <section
        className="transfer-panel"
        onDragOver={(event) => {
          event.preventDefault()
          if (!uploading) setDragging(true)
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
        }}
        onDrop={(event) => {
          event.preventDefault()
          setDragging(false)
          if (uploading) return
          const dropped = event.dataTransfer.files?.[0]
          if (dropped) pickFile(dropped)
        }}
      >
        <div
          className={`transfer-drop${dragging ? ' is-dragging' : ''}${uploading ? ' is-busy' : ''}`}
          onClick={() => {
            if (!uploading) inputRef.current?.click()
          }}
        >
          {file ? (
            <>
              <div className="transfer-drop__name">{file.name}</div>
              <div className="transfer-drop__hint">{formatBytes(file.size)} · 可在下方重新选择，或拖入新文件</div>
            </>
          ) : (
            <>
              <div className="transfer-drop__name">选择文件上传，或拖拽到这里</div>
              <div className="transfer-drop__hint">单文件上限以服务器配置为准（默认 200 MB）</div>
            </>
          )}
          <input
            ref={inputRef}
            className="transfer-drop__input"
            type="file"
            aria-label="选择要上传的文件"
            disabled={uploading}
            onChange={(event) => {
              const selected = event.target.files?.[0] ?? null
              if (selected) pickFile(selected)
            }}
          />
          <button type="button" className="ghost-button transfer-drop__trigger" disabled={uploading}>
            选择文件
          </button>
        </div>

        <div className="transfer-expiry">
          <span className="transfer-expiry__label">有效期</span>
          <div className="transfer-pills" role="group" aria-label="链接有效期">
            {EXPIRY_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`transfer-pill${expiry === option.value ? ' is-active' : ''}`}
                onClick={() => setExpiry(option.value)}
                disabled={uploading}
              >
                {option.label}
              </button>
            ))}
          </div>
          <span className="transfer-expiry__hint">{currentExpiry.hint}</span>
        </div>

        <div className="transfer-actions">
          <button type="button" className="primary-button" disabled={!file || uploading} onClick={() => void handleUpload()}>
            {uploading ? `上传中 ${progress}%` : '上传并生成链接'}
          </button>
          {file && !uploading && (
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                pickFile(null)
                if (inputRef.current) inputRef.current.value = ''
              }}
            >
              取消选择
            </button>
          )}
        </div>

        {uploading && (
          <div className="transfer-progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: `${progress}%` }} />
          </div>
        )}
        {error && <p className="notice notice--warn">{error}</p>}
        <p className="transfer-warning">任何拿到链接的人都能下载，请勿上传敏感文件；到期后链接与文件会自动失效。</p>
      </section>

      {result && (
        <section className="transfer-result">
          <div className="transfer-result__head">
            <h2 className="transfer-result__title">链接已生成</h2>
            <span className="transfer-result__expire">有效至 {formatDateTime(result.expiresAt)}</span>
          </div>
          <div className="transfer-result__body">
            <div className="transfer-result__info">
              <div className="transfer-result__name" title={result.filename}>
                {result.filename}
              </div>
              <div className="transfer-result__meta">{formatBytes(result.size)}</div>
              <div className="transfer-link">
                <input
                  className="transfer-link__input"
                  readOnly
                  value={transferAbsoluteUrl(result.path)}
                  onFocus={(event) => event.currentTarget.select()}
                  aria-label="分享链接"
                />
                <button type="button" className="primary-button" onClick={() => void copyLink(result)}>
                  {copied === result.token ? '已复制' : '复制链接'}
                </button>
              </div>
              <a className="link-button" href={result.path} target="_blank" rel="noreferrer">
                打开公开页 ↗
              </a>
            </div>
            <canvas ref={qrRef} className="transfer-result__qr" aria-label="分享链接二维码" />
          </div>
        </section>
      )}

      <section className="transfer-manage">
        <div className="transfer-manage__head">
          <h2 className="transfer-manage__title">我的上传</h2>
          <button type="button" className="ghost-button" onClick={() => void loadList()} disabled={listLoading}>
            刷新
          </button>
        </div>

        {listLoading && items.length === 0 && <p className="empty-state">正在加载上传记录…</p>}
        {listError && <p className="notice notice--warn">{listError}</p>}
        {!listLoading && !listError && items.length === 0 && (
          <p className="empty-state">还没有上传记录。选择一个文件，生成第一条分享链接。</p>
        )}

        {items.length > 0 && (
          <ul className="transfer-list">
            {items.map((item) => (
              <li key={item.id} className="transfer-item">
                <div className="transfer-item__main">
                  <span className="transfer-item__name" title={item.filename}>
                    {item.filename}
                  </span>
                  <span className="transfer-item__meta">
                    {formatBytes(item.size)} · {remainingText(item.expiresAt)} · 到期 {formatDateTime(item.expiresAt)}
                  </span>
                </div>
                <div className="transfer-item__actions">
                  <button type="button" className="ghost-button" onClick={() => void copyLink(item)}>
                    {copied === item.token ? '已复制' : '复制链接'}
                  </button>
                  <a className="ghost-button" href={item.path} target="_blank" rel="noreferrer">
                    打开
                  </a>
                  <button type="button" className="ghost-button transfer-item__danger" onClick={() => setDeleteTarget(item)}>
                    删除
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {deleteTarget && (
        <div className="dialog-backdrop" role="presentation" onClick={() => !deleting && setDeleteTarget(null)}>
          <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="transfer-delete-title" onClick={(event) => event.stopPropagation()}>
            <h2 className="dialog__title" id="transfer-delete-title">
              删除这条分享？
            </h2>
            <p className="dialog__hint" title={deleteTarget.filename}>
              {deleteTarget.filename}
            </p>
            <p className="transfer-dialog__text">删除后链接立即失效，服务器上的文件也会被移除。</p>
            <div className="dialog__actions">
              <button type="button" className="ghost-button" onClick={() => setDeleteTarget(null)} disabled={deleting}>
                取消
              </button>
              <button type="button" className="primary-button" onClick={() => void confirmDelete()} disabled={deleting}>
                {deleting ? '删除中…' : '删除'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
