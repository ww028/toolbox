import { useState } from 'react'
import { downloadBlob, safeFilename } from '@/lib/download'
import { buildEpub, chaptersFromText, type EpubChapter } from '../epub'
import { addBook, type Book } from '../library'

interface Props {
  onCreated: (book: Book) => void
  onClose: () => void
}

export default function EpubMaker({ onCreated, onClose }: Props) {
  const [filename, setFilename] = useState('')
  const [kind, setKind] = useState<'txt' | 'md'>('txt')
  const [title, setTitle] = useState('')
  const [author, setAuthor] = useState('')
  const [chapters, setChapters] = useState<EpubChapter[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const pick = async (file: File) => {
    if (!/\.(txt|md|markdown)$/i.test(file.name)) {
      setError('请选择 .txt、.md 或 .markdown 文件')
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    setChapters([])
    try {
      const text = await file.text()
      const nextKind = /\.(md|markdown)$/i.test(file.name) ? 'md' : 'txt'
      const nextChapters = await chaptersFromText(text, nextKind)
      setFilename(file.name)
      setKind(nextKind)
      setTitle(file.name.replace(/\.[^.]+$/, '') || '未命名书籍')
      setChapters(nextChapters.slice(0, 500))
      if (nextChapters.length > 500) setError('章节过多，仅取前 500 章生成')
      else setNotice(`已识别 ${nextChapters.length} 章，约 ${text.length} 字`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '读取文件失败')
    } finally {
      setBusy(false)
    }
  }

  const generate = async () => {
    if (chapters.length === 0) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const bytes = buildEpub({ title: title.trim() || '未命名书籍', author: author.trim(), chapters })
      const name = `${safeFilename(title.trim() || '未命名书籍')}.epub`
      const file = new File([bytes.buffer as ArrayBuffer], name, { type: 'application/epub+zip' })
      downloadBlob(file, name)
      const book = await addBook(file)
      onCreated(book)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '生成 EPUB 失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="eb-maker-backdrop" onClick={onClose}>
      <div className="eb-maker" role="dialog" aria-modal="true" aria-label="制作 EPUB" onClick={(event) => event.stopPropagation()}>
        <header className="eb-maker-head">
          <div>
            <h2>制作 EPUB</h2>
            <p>把 TXT 或 Markdown 转成 EPUB，生成后下载并加入书架。</p>
          </div>
          <button type="button" className="ghost-button" onClick={onClose}>关闭</button>
        </header>

        <label className="eb-maker-file">
          <span>源文件</span>
          <input
            type="file"
            accept=".txt,.md,.markdown,text/plain,text/markdown"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void pick(file)
            }}
          />
          {filename && <small>{filename} · {kind === 'md' ? 'Markdown' : '纯文本'}</small>}
        </label>

        <div className="eb-maker-grid">
          <label>
            <span>书名</span>
            <input value={title} onChange={(event) => setTitle(event.target.value)} disabled={busy} />
          </label>
          <label>
            <span>作者</span>
            <input value={author} onChange={(event) => setAuthor(event.target.value)} placeholder="可选" disabled={busy} />
          </label>
        </div>

        {error && <p className="eb-maker-error" role="alert">{error}</p>}
        {notice && <p className="eb-maker-notice">{notice}</p>}
        {chapters.length > 0 && (
          <div className="eb-maker-chapters">
            <strong>章节目录</strong>
            <ol>
              {chapters.slice(0, 8).map((chapter, index) => <li key={index}>{chapter.title}</li>)}
            </ol>
            {chapters.length > 8 && <span>还有 {chapters.length - 8} 章…</span>}
          </div>
        )}

        <div className="eb-maker-actions">
          <button type="button" className="primary-button" disabled={busy || chapters.length === 0} onClick={() => void generate()}>
            {busy ? '处理中…' : '生成并加入书架'}
          </button>
          <button type="button" className="ghost-button" disabled={busy} onClick={onClose}>取消</button>
        </div>
      </div>
    </div>
  )
}
