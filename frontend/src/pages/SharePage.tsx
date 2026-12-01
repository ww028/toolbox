import type { CSSProperties } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { getShared } from '@/lib/api/share'
import type { SharedDoc } from '@/lib/api/share'
import { applyTheme, getStoredTheme } from '@/lib/theme'
import { extractToc } from '@/lib/md/toc'
import { MarkdownView } from '@/tools/markdown-reader/components/MarkdownView'
import { TocPanel } from '@/tools/markdown-reader/components/TocPanel'

/** 公开只读页：无需登录，链接即凭证 */
export default function SharePage() {
  const { token = '' } = useParams<{ token: string }>()
  const [doc, setDoc] = useState<SharedDoc | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const toc = useMemo(() => (doc ? extractToc(doc.content) : []), [doc])

  useEffect(() => {
    applyTheme(getStoredTheme())
    const meta = document.createElement('meta')
    meta.name = 'robots'
    meta.content = 'noindex, nofollow'
    document.head.appendChild(meta)
    return () => {
      meta.remove()
    }
  }, [])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    getShared(token)
      .then((data) => {
        if (alive) setDoc(data)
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

  if (loading) {
    return (
      <div className="share-page">
        <div className="share-state">正在打开共享文档…</div>
      </div>
    )
  }

  if (error || !doc) {
    return (
      <div className="share-page">
        <div className="share-state">
          <h1>链接无效</h1>
          <p>{error || '这个共享链接已被撤销，或从未存在。'}</p>
          <p className="share-state__hint">请向分享者重新索取一个新链接。</p>
        </div>
      </div>
    )
  }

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
        <div className="reader-layout">
          <aside className="reader-layout__toc">
            <TocPanel items={toc} />
          </aside>

          <article className="reader-article" style={{ '--reader-font-size': '17px', '--reader-width': '760px' } as CSSProperties}>
            <h1 className="reader-article__title">{doc.title}</h1>
            <div className="reader-article__meta">
              {doc.filename} · 更新于 {new Date(doc.updatedAt).toLocaleString('zh-CN')}
            </div>
            <MarkdownView content={doc.content} />
          </article>
        </div>
      </div>
    </div>
  )
}
