import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ApiError } from '@/lib/api/client'
import { getSharedChecklist, type SharedChecklist } from '@/lib/api/checklists'
import { useAuth } from '@/lib/auth'
import { isLocalMode } from '@/lib/repo'
import { checklistRepository } from '@/tools/packing-list/repository'

/** 公开只读清单页：无需登录即可查看；登录后可复制到自己的清单 */
export default function ChecklistSharePage() {
  const { token = '' } = useParams<{ token: string }>()
  const location = useLocation()
  const navigate = useNavigate()
  const { me, loading: authLoading } = useAuth()
  const [data, setData] = useState<SharedChecklist | null>(null)
  const [loading, setLoading] = useState(!isLocalMode)
  const [error, setError] = useState('')
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState('')

  useEffect(() => {
    const meta = document.createElement('meta')
    meta.name = 'robots'
    meta.content = 'noindex, nofollow'
    document.head.appendChild(meta)
    return () => meta.remove()
  }, [])

  useEffect(() => {
    if (isLocalMode) return
    let alive = true
    setLoading(true)
    setError('')
    getSharedChecklist(token)
      .then((data) => {
        if (alive) setData(data)
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : '链接无效或已被撤销')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [token])

  const handleImport = async () => {
    if (!data || importing) return
    setImporting(true)
    setImportError('')
    try {
      const created = await checklistRepository.create({ name: data.name, groups: data.groups })
      navigate(`/tools/packing-list/${created.id}`)
    } catch (err) {
      setImportError(err instanceof ApiError ? err.message : '添加失败，请稍后重试')
    } finally {
      setImporting(false)
    }
  }

  if (isLocalMode) {
    return (
      <div className="share-page">
        <div className="share-state">
          <h1>需要服务器版</h1>
          <p>纯前端版没有可公开访问的存储，无法打开清单分享链接。</p>
          <p className="share-state__hint">
            <Link to="/" className="link-button">返回首页 →</Link>
          </p>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="share-page">
        <div className="share-state">正在打开共享清单…</div>
      </div>
    )
  }

  if (error || !data) {
    return (
      <div className="share-page">
        <div className="share-state">
          <h1>链接无效</h1>
          <p>{error || '这个分享链接已被撤销，或从未存在。'}</p>
          <p className="share-state__hint">请向分享者重新索取一个新链接。</p>
        </div>
      </div>
    )
  }

  const loginHref = `/login?next=${encodeURIComponent(location.pathname)}`

  return (
    <div className="share-page">
      <header className="share-header">
        <a className="share-header__brand" href="/">
          <span className="share-header__mark">TB</span>
          Toolbox
        </a>
        <span className="share-header__tag">只读共享</span>
      </header>

      <div className="share-main">
        <article className="share-checklist">
          <h1 className="share-checklist__title">{data.name}</h1>
          <p className="share-checklist__meta">
            {data.itemCount} 件物品 · {data.groups.length} 个分组
          </p>

          {data.groups.map((group) => (
            <section key={group.id} className="share-checklist__group">
              <h2>{group.name}</h2>
              <ul>
                {group.items.map((item) => (
                  <li key={item.id}>
                    <span>{item.name}</span>
                    {item.qty && item.qty !== '1' && <span className="share-checklist__qty">×{item.qty}</span>}
                  </li>
                ))}
              </ul>
            </section>
          ))}

          <div className="share-checklist__actions">
            {authLoading ? (
              <span className="share-checklist__hint">正在确认登录状态…</span>
            ) : me?.authenticated ? (
              <button type="button" className="primary-button" disabled={importing} onClick={() => void handleImport()}>
                {importing ? '正在添加…' : '加到我的清单'}
              </button>
            ) : (
              <Link to={loginHref} className="primary-button">登录后加到我的清单</Link>
            )}
          </div>
          {importError && <p className="share-checklist__error" role="alert">{importError}</p>}
          <p className="share-checklist__hint">只会复制清单的名称、分组和物品，不会带入对方的勾选进度或历史记录。</p>
        </article>
      </div>
    </div>
  )
}
