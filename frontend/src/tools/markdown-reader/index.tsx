import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '@/lib/api/client'
import { useAuth } from '@/lib/auth'
import { capabilities, repo } from '@/lib/repo'
import type { FilePage, FileSummary } from '@/lib/repo'
import { FileTable } from './components/FileTable'
import { RenameDialog } from './components/RenameDialog'
import { ShareDialog } from './components/ShareDialog'
import { UploadZone } from './components/UploadZone'

export default function MarkdownReaderPage() {
  const { refresh: refreshQuota } = useAuth()
  const [data, setData] = useState<FilePage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [uploading, setUploading] = useState(false)
  const [renameTarget, setRenameTarget] = useState<FileSummary | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [shareTarget, setShareTarget] = useState<FileSummary | null>(null)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null)
  const firstLoad = useRef(true)

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 300)
    return () => clearTimeout(timer)
  }, [query])

  const load = useCallback(async () => {
    if (firstLoad.current) setLoading(true)
    setError('')
    try {
      const page = await repo.listFiles({ q: debouncedQuery, pageSize: 50 })
      setData(page)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '加载失败，请检查后端服务是否启动')
    } finally {
      firstLoad.current = false
      setLoading(false)
    }
  }, [debouncedQuery])

  useEffect(() => {
    void load()
  }, [load])

  const handleUpload = async (files: File[]) => {
    setUploading(true)
    setNotice(null)
    try {
      const result = await repo.uploadFiles(files)
      const messages: string[] = []
      if (result.items.length > 0) messages.push(`已上传 ${result.items.length} 个文件`)
      if (result.duplicated.length > 0) messages.push(`${result.duplicated.length} 个文件内容已存在`)
      if (result.failures.length > 0) {
        messages.push(
          ...result.failures.map((f) => `${f.filename}：${f.message}`),
        )
      }
      setNotice({
        tone: result.failures.length > 0 ? 'warn' : 'ok',
        text: messages.join('；') || '没有可上传的文件',
      })
      await load()
      void refreshQuota()
    } catch (err) {
      setNotice({ tone: 'warn', text: err instanceof ApiError ? err.message : '上传失败' })
    } finally {
      setUploading(false)
    }
  }

  const handleRenameSubmit = async (title: string) => {
    if (!renameTarget) return
    setRenaming(true)
    try {
      const saved = await repo.renameFile(renameTarget.id, title)
      setNotice({ tone: 'ok', text: `已改名为《${saved.title}》` })
      setRenameTarget(null)
      await load()
    } catch (err) {
      setNotice({ tone: 'warn', text: err instanceof ApiError ? err.message : '改名失败' })
    } finally {
      setRenaming(false)
    }
  }

  const handleExport = async () => {
    try {
      const blob = await repo.exportAll?.()
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `toolbox-backup-${new Date().toISOString().slice(0, 10)}.json`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 0)
      setNotice({ tone: 'ok', text: '已导出备份，请妥善保存' })
    } catch (err) {
      setNotice({ tone: 'warn', text: err instanceof ApiError ? err.message : '导出失败' })
    }
  }

  const handleImport = async (file: File) => {
    try {
      const result = await repo.importAll?.(file)
      if (result) {
        const skipped = result.skipped > 0 ? `，跳过 ${result.skipped} 篇（重复或内容为空）` : ''
        setNotice({ tone: result.skipped > 0 ? 'warn' : 'ok', text: `已导入 ${result.imported} 篇${skipped}` })
      }
      await load()
    } catch (err) {
      setNotice({ tone: 'warn', text: err instanceof ApiError ? err.message : '导入失败，请确认是 Toolbox 导出的备份' })
    }
  }

  const handleDelete = async (item: FileSummary) => {
    if (!window.confirm(`确认删除《${item.title}》？`)) return
    try {
      await repo.deleteFile(item.id)
      setNotice({ tone: 'ok', text: `已删除《${item.title}》` })
      await load()
    } catch (err) {
      setNotice({ tone: 'warn', text: err instanceof ApiError ? err.message : '删除失败' })
    }
  }

  return (
    <section className="page page--wide">
      <header className="page-header">
        <div>
          <h1 className="page__title">Markdown 阅读器</h1>
          <p className="page__subtitle">
            上传 Markdown，像读飞书文档一样阅读。
            {data ? ` 当前共 ${data.total} 篇。` : ''}
          </p>
        </div>
        <input
          className="search-input"
          type="search"
          placeholder="搜索标题或文件名"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </header>

      <UploadZone onFiles={handleUpload} busy={uploading} />

      {capabilities.canExport && (
        <div className="backup-bar">
          <span className="backup-bar__hint">
            {capabilities.canImport
              ? '数据只存在当前浏览器，清理缓存会丢失，建议定期导出备份。'
              : '导出当前账号的全部 Markdown 文档（含正文）。'}
          </span>
          <button type="button" className="link-button" onClick={() => void handleExport()}>
            导出备份
          </button>
          {capabilities.canImport && (
            <label className="link-button backup-bar__import">
              导入备份
              <input
                type="file"
                accept="application/json,.json"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (file) void handleImport(file)
                  event.target.value = ''
                }}
              />
            </label>
          )}
        </div>
      )}

      {notice && <div className={`notice notice--${notice.tone}`}>{notice.text}</div>}

      {loading && <div className="empty-state">加载中…</div>}

      {!loading && error && (
        <div className="empty-state">
          <div>{error}</div>
          <button type="button" className="link-button" onClick={() => void load()}>
            重试
          </button>
        </div>
      )}

      {!loading && !error && data && data.items.length === 0 && (
        <div className="empty-state">
          {debouncedQuery ? '没有匹配的文件' : '还没有文件，先上传一篇 Markdown 试试'}
        </div>
      )}

      {!loading && !error && data && data.items.length > 0 && (
        <FileTable
          items={data.items}
          onDelete={(item) => void handleDelete(item)}
          onRename={setRenameTarget}
          onShare={capabilities.canShare ? setShareTarget : undefined}
        />
      )}

      {renameTarget && (
        <RenameDialog
          initialTitle={renameTarget.title}
          filename={renameTarget.filename}
          busy={renaming}
          onCancel={() => setRenameTarget(null)}
          onSubmit={(title) => void handleRenameSubmit(title)}
        />
      )}

      {shareTarget && (
        <ShareDialog
          item={shareTarget}
          onClose={() => setShareTarget(null)}
          onNotice={(text, tone) => setNotice({ text, tone })}
        />
      )}
    </section>
  )
}
