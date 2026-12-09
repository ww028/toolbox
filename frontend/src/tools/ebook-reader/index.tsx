import { useEffect, useMemo, useRef, useState } from 'react'
import { isLocalMode } from '@/lib/repo'
import { addBook, detectBookLanguage, listBooks, removeBook, takeShelfWarning, updateBook, uploadBook, type Book } from './library'
import EpubMaker from './components/EpubMaker'
import Reader from './Reader'
import './style.css'

const bytes = (n: number) => n < 1000 ? `${n} B` : n < 1e6 ? `${+(n / 1000).toFixed(2)} KB` : `${+(n / 1e6).toFixed(2)} MB`
const message = (e: unknown) => e instanceof Error ? e.message : '操作失败，请重试。'
const bookKey = (book: Book) => `${book.source}:${book.id}`
type Sort = 'recent' | 'added' | 'title'
type ShelfFilter = 'all' | 'zh' | 'foreign'

const FILTERS: { key: ShelfFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'zh', label: '中文' },
  { key: 'foreign', label: '外文' },
]

/** 语言缺失按中文归类；用户手动选过 AI 模式时以模式为准 */
function languageKind(book: Book): 'zh' | 'foreign' {
  if (book.aiProfile) return book.aiProfile === 'translate' ? 'foreign' : 'zh'
  const lang = (book.language || '').trim().toLowerCase()
  return lang && !lang.startsWith('zh') ? 'foreign' : 'zh'
}

function BookCard({ book, serverMode, uploading, onOpen, onRemove, onUpload }: {
  book: Book
  serverMode: boolean
  uploading: boolean
  onOpen: () => void
  onRemove: () => void
  onUpload: () => void
}) {
  const [cover, setCover] = useState('')
  useEffect(() => {
    if (book.coverUrl) {
      setCover(book.coverUrl)
      return
    }
    if (!book.cover) {
      setCover('')
      return
    }
    const url = URL.createObjectURL(book.cover)
    setCover(url)
    return () => URL.revokeObjectURL(url)
  }, [book.id, book.source, book.cover, book.coverUrl])
  const progress = Math.min(100, Math.max(0, (book.percentage ?? 0) * 100))
  const progressText = progress > 0 ? progress.toFixed(2) : ''
  const local = serverMode && book.source === 'local'
  return <div className="eb-card">
    <button type="button" className="eb-cover" aria-label={`打开 ${book.title}`} onClick={onOpen}>
      {cover
        ? <img src={cover} alt={book.title} onError={() => setCover('')} />
        : <span className="eb-cover-fallback" aria-hidden="true">
          <span className="eb-cover-title">{book.title}</span>
          <span className="eb-cover-author">{book.author || '未知作者'}</span>
        </span>}
    </button>
    <div className="eb-card-info">
      <button type="button" className="eb-open" onClick={onOpen}><strong title={book.title}>{book.title}</strong></button>
      <div className="eb-card-meta">
        <small>{book.author || '未知作者'} · {bytes(book.size)}</small>
        {local && <span className="eb-local-tag">仅本地</span>}
      </div>
      {progress > 0 && <div className="eb-card-progress"><div style={{ width: `${progress}%` }} /></div>}
      <small className="eb-muted">{progress > 0 ? `已读 ${progressText}%` : '未开始'}{book.bookmarks?.length ? ` · ${book.bookmarks.length} 个书签` : ''}{book.annotations?.length ? ` · ${book.annotations.length} 个标记` : ''}</small>
      {local && <button type="button" className="link-button eb-upload-server" disabled={uploading} onClick={onUpload}>
        {uploading ? '正在上传…' : '上传到服务器'}
      </button>}
    </div>
    <button type="button" className="eb-remove" aria-label={`删除 ${book.title}`} onClick={onRemove}>删除</button>
  </div>
}

export default function EbookReader() {
  const [books, setBooks] = useState<Book[] | null>(null)
  const [current, setCurrent] = useState<Book | null>(null)
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState<Set<number>>(() => new Set())
  const [error, setError] = useState('')
  const [sort, setSort] = useState<Sort>('recent')
  const [filter, setFilter] = useState<ShelfFilter>('all')
  const [makerOpen, setMakerOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const sorted = useMemo(() => {
    const list = [...(books ?? [])]
    if (sort === 'title') return list.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'))
    if (sort === 'added') return list.sort((a, b) => b.addedAt - a.addedAt)
    return list.sort((a, b) => (b.lastReadAt ?? b.addedAt) - (a.lastReadAt ?? a.addedAt))
  }, [books, sort])
  const counts = useMemo(() => {
    const list = books ?? []
    const zh = list.filter(book => languageKind(book) === 'zh').length
    return { all: list.length, zh, foreign: list.length - zh }
  }, [books])
  const visible = useMemo(
    () => filter === 'all' ? sorted : sorted.filter(book => languageKind(book) === filter),
    [sorted, filter],
  )

  useEffect(() => {
    let active = true
    listBooks().then(items => {
      if (!active) return
      setBooks(items)
      setError(takeShelfWarning() ?? '')
    })
      .catch(e => { if (active) { setBooks([]); setError(`书架读取失败：${message(e)}`) } })
    return () => { active = false }
  }, [])

  // 旧版导入的书没有 dc:language：后台逐本补一次，语言分类才能正确归属
  const languageTried = useRef<Set<string>>(new Set())
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  useEffect(() => {
    const missing = (books ?? []).filter(book => !book.language && !languageTried.current.has(bookKey(book)))
    if (!missing.length) return
    missing.forEach(book => languageTried.current.add(bookKey(book)))
    void (async () => {
      for (const book of missing) {
        if (!alive.current) return
        const language = await detectBookLanguage(book).catch(() => '')
        if (!alive.current || !language) continue
        await updateBook(book, { language })
        if (!alive.current) return
        setBooks(prev => (prev ?? []).map(item => bookKey(item) === bookKey(book) ? { ...item, language } : item))
      }
    })()
  }, [books])

  async function refresh() {
    try {
      setBooks(await listBooks())
      setError(takeShelfWarning() ?? '')
    } catch (e) { setError(`书架读取失败：${message(e)}`) }
  }

  async function importFiles(files: FileList | null) {
    const file = files?.[0]
    if (!file) return
    if (!/\.epub$/i.test(file.name)) { setError('请选择 .epub 文件。'); return }
    setLoading(true); setError('')
    try {
      const book = await addBook(file)
      setBooks(prev => [book, ...(prev ?? [])])
    } catch (e) { setError(`导入失败：${message(e)}`) }
    finally { setLoading(false) }
  }

  async function syncToServer(book: Book) {
    if (book.source !== 'local' || uploading.has(book.id)) return
    setUploading(prev => new Set(prev).add(book.id))
    setError('')
    try {
      const uploaded = await uploadBook(book)
      setBooks(prev => {
        const list = prev ?? []
        let replaced = false
        const mapped = list.map(item => {
          if (item.source === 'local' && item.id === book.id) {
            replaced = true
            return uploaded
          }
          return item
        })
        // 上传期间本地书被删除时，也要把云端结果补进书架
        const merged = replaced ? mapped : [uploaded, ...mapped]
        // 同一本书可能已在云端（上传去重），按来源 + id 去重，避免出现两张卡
        const seen = new Set<string>()
        return merged.filter(item => {
          const key = bookKey(item)
          if (seen.has(key)) return false
          seen.add(key)
          return true
        })
      })
    } catch (e) { setError(`上传失败：${message(e)}`) }
    finally {
      setUploading(prev => {
        const next = new Set(prev)
        next.delete(book.id)
        return next
      })
    }
  }

  async function remove(book: Book) {
    const where = book.source === 'local' ? '本地书架' : '服务器'
    const extra = book.source === 'local' ? '本地文件会被删除。' : '删除后其他设备也会同步消失。'
    if (!window.confirm(`从${where}删除「${book.title}」？${extra}`)) return
    try {
      await removeBook(book)
      setBooks(prev => (prev ?? []).filter(item => bookKey(item) !== bookKey(book)))
    } catch (e) { setError(`删除失败：${message(e)}`) }
  }

  if (current) return <Reader book={current} onBack={() => { setCurrent(null); void refresh() }} onMeta={patch => {
    setCurrent(book => book ? { ...book, ...patch } : book)
    setBooks(prev => (prev ?? []).map(item => bookKey(item) === bookKey(current) ? { ...item, ...patch } : item))
  }} />

  return <section className="page page--wide ebook">
    <header className="page-header">
      <div>
        <h1 className="page__title">电子书阅读器</h1>
        <p className="page__subtitle">打开 EPUB 电子书，支持目录、翻页、字号和阅读进度。{isLocalMode ? '书籍只保存在当前浏览器。' : '导入后先保存在当前浏览器，可立即阅读；需要跨设备时点书籍上的「上传到服务器」。'}</p>
      </div>
      <div className="eb-head-actions">
        {books?.length ? <select className="eb-sort" value={sort} aria-label="书架排序" onChange={e => setSort(e.target.value as Sort)}>
          <option value="recent">最近阅读</option>
          <option value="added">导入时间</option>
          <option value="title">书名</option>
        </select> : null}
        <button type="button" className="ghost-button" onClick={() => setMakerOpen(true)}>制作 EPUB</button>
        <label className="eb-upload primary-button">
          {loading ? '正在解析 EPUB…' : '导入 EPUB'}
          <input ref={input} type="file" accept=".epub,application/epub+zip" disabled={loading} aria-label="导入 EPUB"
            onChange={e => { void importFiles(e.target.files); e.target.value = '' }} />
        </label>
      </div>
    </header>
    {error && <p className="eb-error" role="alert">{error}</p>}
    {books?.length ? <div className="eb-filters" role="group" aria-label="书籍分类">
      {FILTERS.map(item => <button key={item.key} type="button" className="eb-tool eb-filter"
        aria-pressed={filter === item.key} onClick={() => setFilter(item.key)}>
        {item.label}<span className="eb-filter-count">{counts[item.key]}</span>
      </button>)}
    </div> : null}
    {books === null ? <p className="eb-hint">正在读取书架…</p>
      : books.length ? visible.length ? <div className="eb-shelf">
        {visible.map(book => <BookCard key={bookKey(book)} book={book} serverMode={!isLocalMode}
          uploading={uploading.has(book.id)} onOpen={() => setCurrent(book)}
          onRemove={() => void remove(book)} onUpload={() => void syncToServer(book)} />)}
      </div> : <p className="eb-hint">没有{FILTERS.find(item => item.key === filter)?.label}书籍。</p>
      : <label className="eb-drop">
        <strong>{loading ? '正在解析 EPUB…' : '导入第一本电子书'}</strong>
        <span>支持标准 EPUB 文件，也可以从 TXT / Markdown 制作 EPUB，{isLocalMode ? '书籍保存在当前浏览器' : '导入后先保存在当前浏览器，可随时上传到账号'}</span>
        <input type="file" accept=".epub,application/epub+zip" disabled={loading} aria-label="导入 EPUB"
          onChange={e => { void importFiles(e.target.files); e.target.value = '' }} />
      </label>}
    {makerOpen && <EpubMaker onClose={() => setMakerOpen(false)} onCreated={book => {
      setBooks(prev => [book, ...(prev ?? [])])
      setMakerOpen(false)
    }} />}
  </section>
}
