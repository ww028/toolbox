import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { getTransferMeta, transferDownloadUrl, type TransferMeta } from '@/lib/api/transfer'
import { formatBytes } from '@/lib/format'
import '@/tools/file-transfer/style.css'

/** 公开下载页：链接即凭证，不要求登录 */
export default function TransferPage() {
  const { token = '' } = useParams<{ token: string }>()
  const [meta, setMeta] = useState<TransferMeta | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const robots = document.createElement('meta')
    robots.name = 'robots'
    robots.content = 'noindex, nofollow'
    document.head.appendChild(robots)
    return () => {
      robots.remove()
    }
  }, [])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    setMeta(null)
    getTransferMeta(token)
      .then((data) => {
        if (alive) setMeta(data)
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : '链接不存在或已过期')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [token])

  return (
    <div className="share-page">
      <header className="share-header">
        <a className="share-header__brand" href="/">
          <span className="share-header__mark">TB</span>
          Toolbox
        </a>
        <span className="share-header__tag">文件中转</span>
      </header>

      <div className="share-main">
        {loading && <div className="share-state">正在打开分享链接…</div>}

        {!loading && (error || !meta) && (
          <div className="share-state">
            <h1>链接无效</h1>
            <p>{error || '链接不存在或已过期。'}</p>
            <p className="share-state__hint">请向分享者重新索取一个新链接。</p>
          </div>
        )}

        {!loading && meta && (
          <div className="transfer-public">
            <div className="transfer-public__card">
              <span className="transfer-public__badge">文件下载</span>
              <h1 className="transfer-public__name">{meta.filename}</h1>
              <p className="transfer-public__meta">
                {formatBytes(meta.size)} · 链接有效至 {new Date(meta.expiresAt).toLocaleString('zh-CN', { hour12: false })}
              </p>
              <a className="transfer-public__download" href={transferDownloadUrl(token)}>
                下载文件
              </a>
              <p className="transfer-public__hint">链接到期后自动失效。请勿将链接转发给不信任的人。</p>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
