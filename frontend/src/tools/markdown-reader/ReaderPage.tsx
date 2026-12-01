import type { CSSProperties } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ApiError } from '@/lib/api/client'
import { repo } from '@/lib/repo'
import type { FileDetail } from '@/lib/api/client'
import { applyTheme, getStoredTheme } from '@/lib/theme'
import type { ThemeMode } from '@/lib/theme'
import { extractToc } from '@/lib/md/toc'
import { MarkdownView } from './components/MarkdownView'
import { ReaderToolbar } from './components/ReaderToolbar'
import { TocPanel } from './components/TocPanel'

export default function ReaderPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()

  const [doc, setDoc] = useState<FileDetail | null>(null)
  const [content, setContent] = useState('')
  const [revision, setRevision] = useState(0)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [theme, setTheme] = useState<ThemeMode>(() => getStoredTheme())
  const [fontSize, setFontSize] = useState(17)
  const [width, setWidth] = useState(760)

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  useEffect(() => {
    if (!id) return
    let alive = true
    setLoading(true)
    setError('')

    repo
      .getFile(Number(id))
      .then((detail) => {
        if (!alive) return
        setDoc(detail)
        setContent(detail.content)
        setRevision(detail.revision)
      })
      .catch((err) => {
        if (alive) setError(err instanceof ApiError ? err.message : '加载失败')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })

    return () => {
      alive = false
    }
  }, [id])

  const toc = useMemo(() => (content ? extractToc(content) : []), [content])

  /** 勾选 / 取消勾选：只替换原始 Markdown 里那一个标记，带版本号防覆盖 */
  const handleToggleTask = async (offset: number, checked: boolean) => {
    if (!doc || saving) return

    const next = content.slice(0, offset + 1) + (checked ? 'x' : ' ') + content.slice(offset + 2)
    if (next === content) return

    const previous = content
    setContent(next) // 先乐观更新，失败再回滚
    setSaving(true)
    setSaveError('')

    try {
      const saved = await repo.saveContent(doc.id, next, revision)
      setContent(saved.content)
      setRevision(saved.revision)
      setDoc((current) => (current ? { ...current, ...saved } : current))
    } catch (err) {
      setContent(previous)
      setSaveError(err instanceof ApiError ? err.message : '保存失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <div className="empty-state">加载中…</div>

  if (error || !doc) {
    return (
      <div className="empty-state">
        <div>{error || '文件不存在'}</div>
        <button type="button" className="link-button" onClick={() => navigate('/tools/markdown-reader')}>
          返回列表
        </button>
      </div>
    )
  }

  return (
    <div className="reader">
      <ReaderToolbar
        fileName={doc.filename}
        onDownload={() => void repo.downloadFile(doc.id, doc.filename)}
        theme={theme}
        fontSize={fontSize}
        width={width}
        onBack={() => navigate('/tools/markdown-reader')}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        onFontSizeChange={setFontSize}
        onWidthChange={setWidth}
      />

      {(saving || saveError) && (
        <div className={`reader-save-hint${saveError ? ' is-error' : ''}`}>
          {saveError || '保存中…'}
        </div>
      )}

      <div className="reader-layout">
        <aside className="reader-layout__toc">
          <TocPanel items={toc} />
        </aside>

        <article
          className="reader-article"
          style={
            {
              '--reader-font-size': `${fontSize}px`,
              '--reader-width': `${width}px`,
            } as CSSProperties
          }
        >
          <h1 className="reader-article__title">{doc.title}</h1>
          <div className="reader-article__meta">
            {doc.filename} · {new Date(doc.updatedAt).toLocaleString('zh-CN')}
          </div>
          <MarkdownView content={content} onToggleTask={(offset, checked) => void handleToggleTask(offset, checked)} />
        </article>
      </div>
    </div>
  )
}
