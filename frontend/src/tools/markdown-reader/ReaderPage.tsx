import type { CSSProperties, KeyboardEvent } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ApiError } from '@/lib/api/client'
import { repo } from '@/lib/repo'
import type { FileDetail } from '@/lib/api/client'
import { applyTheme, getStoredTheme } from '@/lib/theme'
import type { ThemeMode } from '@/lib/theme'
import { extractTitle } from '@/lib/doc'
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
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [dirty, setDirty] = useState(false)
  const [saveHint, setSaveHint] = useState('')
  const [conflict, setConflict] = useState(false)
  const [previewVisible, setPreviewVisible] = useState(true)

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

  // 编辑时目录和预览都跟着草稿走
  const shownContent = editing ? draft : content
  const toc = useMemo(() => (shownContent ? extractToc(shownContent) : []), [shownContent])
  const previewTitle = useMemo(
    () => (doc ? extractTitle(shownContent, doc.filename) : ''),
    [shownContent, doc],
  )

  useEffect(() => {
    if (!dirty) return
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [dirty])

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

  const startEdit = () => {
    setDraft(content)
    setDirty(false)
    setSaveError('')
    setSaveHint('')
    setConflict(false)
    setPreviewVisible(true)
    setEditing(true)
  }

  const cancelEdit = () => {
    if (dirty && !window.confirm('放弃未保存的修改？')) return
    setDraft(content)
    setDirty(false)
    setSaveError('')
    setSaveHint('')
    setConflict(false)
    setEditing(false)
  }

  const handleBack = () => {
    if (editing && dirty && !window.confirm('还有未保存的修改，确定离开？')) return
    navigate('/tools/markdown-reader')
  }

  const saveDraft = async (baseRevision?: number) => {
    if (!doc || saving) return
    if (!draft.trim()) {
      setSaveError('内容不能为空')
      return
    }
    // 长度先按字符粗判，真正的上限由后端把关
    if (draft.length > 8 * 1024 * 1024) {
      setSaveError('内容过长，超过 8MB')
      return
    }

    setSaving(true)
    setSaveError('')
    setSaveHint('')
    try {
      const saved = await repo.saveContent(doc.id, draft, baseRevision ?? revision)
      setDoc((current) => (current ? { ...current, ...saved } : current))
      setContent(saved.content)
      setDraft(saved.content)
      setRevision(saved.revision)
      setDirty(false)
      setConflict(false)
      setSaveHint('已保存')
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setConflict(true)
      } else {
        setSaveError(err instanceof ApiError ? err.message : '保存失败，请重试')
      }
    } finally {
      setSaving(false)
    }
  }

  /** 冲突后拉取服务端最新内容，替换编辑器里的草稿 */
  const reloadLatest = async () => {
    try {
      const latest = await repo.getFile(doc!.id)
      setDoc(latest)
      setContent(latest.content)
      setDraft(latest.content)
      setRevision(latest.revision)
      setDirty(false)
      setConflict(false)
      setSaveHint('已载入最新内容')
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : '加载失败')
    }
  }

  /** 冲突后仍用本地草稿保存：先取最新 revision，再提交 */
  const overwriteLatest = async () => {
    try {
      const latest = await repo.getFile(doc!.id)
      setRevision(latest.revision)
      await saveDraft(latest.revision)
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : '加载失败')
    }
  }

  const handleEditorKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault()
      void saveDraft()
      return
    }
    if (event.key === 'Tab') {
      event.preventDefault()
      const el = event.currentTarget
      const start = el.selectionStart
      const end = el.selectionEnd
      setDraft((current) => current.slice(0, start) + '  ' + current.slice(end))
      setDirty(true)
      requestAnimationFrame(() => {
        el.selectionStart = start + 2
        el.selectionEnd = start + 2
      })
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
        editing={editing}
        dirty={dirty}
        saving={saving}
        onEdit={startEdit}
        onSave={() => void saveDraft()}
        onCancel={cancelEdit}
        previewVisible={previewVisible}
        onTogglePreview={() => setPreviewVisible((current) => !current)}
        onDownload={() => void repo.downloadFile(doc.id, doc.filename)}
        theme={theme}
        fontSize={fontSize}
        width={width}
        onBack={handleBack}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        onFontSizeChange={setFontSize}
        onWidthChange={setWidth}
      />

      {conflict ? (
        <div className="reader-conflict">
          <span>这份文档已在别处被修改，直接保存会覆盖那边的改动。</span>
          <div className="reader-conflict__actions">
            <button type="button" className="link-button" onClick={() => void reloadLatest()}>
              载入最新内容
            </button>
            <button type="button" className="link-button link-button--danger" onClick={() => void overwriteLatest()}>
              用我的版本覆盖
            </button>
          </div>
        </div>
      ) : (
        (saving || saveError || saveHint) && (
          <div className={`reader-save-hint${saveError ? ' is-error' : ''}`}>
            {saveError || (saving ? '保存中…' : saveHint)}
          </div>
        )
      )}

      <div
        className={`reader-layout${editing ? ' reader-layout--editing' : ''}${
          editing && !previewVisible ? ' reader-layout--editing-solo' : ''
        }`}
      >
        {!editing && (
          <aside className="reader-layout__toc">
            <TocPanel items={toc} />
          </aside>
        )}

        {editing && (
          <div className="reader-editor">
            <textarea
              className="reader-editor__input"
              value={draft}
              spellCheck={false}
              aria-label="Markdown 正文"
              onChange={(event) => {
                setDraft(event.target.value)
                setDirty(true)
                setSaveHint('')
              }}
              onKeyDown={handleEditorKeyDown}
            />
          </div>
        )}

        {(!editing || previewVisible) && (
          <article
            className="reader-article"
            style={
              {
                '--reader-font-size': `${fontSize}px`,
                '--reader-width': `${width}px`,
              } as CSSProperties
            }
          >
            <h1 className="reader-article__title">{previewTitle}</h1>
            <div className="reader-article__meta">
              {doc.filename} · {new Date(doc.updatedAt).toLocaleString('zh-CN')}
            </div>
            <MarkdownView
              content={shownContent}
              onToggleTask={editing ? undefined : (offset, checked) => void handleToggleTask(offset, checked)}
            />
          </article>
        )}
      </div>
    </div>
  )
}
