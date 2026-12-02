import { useEffect, useRef, useState } from 'react'
import ePub from 'epubjs'
import { bookFile, updateBook, type Book, type Bookmark } from './library'

interface TocItem { label: string; href: string; subitems?: TocItem[] }
type Flow = 'paginated' | 'scrolled-doc'
type Panel = 'toc' | 'bookmarks' | null

const PREFS_KEY = 'toolbox-ebook-prefs'
interface Prefs { fontSize: number; dark: boolean; flow: Flow; immersive: boolean }

function readPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}')
    return {
      fontSize: typeof raw.fontSize === 'number' ? raw.fontSize : 100,
      dark: Boolean(raw.dark),
      flow: raw.flow === 'scrolled-doc' ? 'scrolled-doc' : 'paginated',
      immersive: Boolean(raw.immersive),
    }
  } catch {
    return { fontSize: 100, dark: false, flow: 'paginated', immersive: false }
  }
}

const message = (e: unknown) => e instanceof Error ? e.message : '电子书打开失败，请确认文件是有效的 EPUB。'
const time = (n: number) => new Date(n).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })

function applyTheme(view: any, dark: boolean) {
  view.themes.register('toolbox', {
    body: {
      color: dark ? '#e6e7e9' : '#1f2328',
      background: dark ? '#1f2023' : '#ffffff',
      'line-height': '1.75',
    },
    a: { color: dark ? '#8bb4ff' : '#2563eb' },
    '::selection': { background: dark ? '#3a4a68' : '#d7e5ff' },
  })
  view.themes.select('toolbox')
}

function Toc({ items, depth = 0, onPick }: { items: TocItem[]; depth?: number; onPick: (href: string) => void }) {
  return <ul className="eb-toc-list">
    {items.map((item, i) => <li key={`${depth}-${i}`} style={{ paddingLeft: depth * 12 }}>
      <button type="button" onClick={() => onPick(item.href)}>{item.label?.trim() || '未命名章节'}</button>
      {item.subitems?.length ? <Toc items={item.subitems} depth={depth + 1} onPick={onPick} /> : null}
    </li>)}
  </ul>
}

export default function Reader({ book, onBack, onMeta }: {
  book: Book
  onBack: () => void
  onMeta: (patch: Partial<Book>) => void
}) {
  const viewer = useRef<HTMLDivElement>(null)
  const rendition = useRef<any>(null)
  const epubRef = useRef<any>(null)
  const last = useRef<{ cfi: string; percentage: number } | null>(null)
  const initial = useRef<Prefs>(readPrefs()).current
  const [toc, setToc] = useState<TocItem[]>([])
  const [panel, setPanel] = useState<Panel>(null)
  const [fontSize, setFontSize] = useState(initial.fontSize)
  const [dark, setDark] = useState(initial.dark)
  const [flow, setFlow] = useState<Flow>(initial.flow)
  const [immersive, setImmersive] = useState(initial.immersive)
  const [percentage, setPercentage] = useState(book.percentage ?? 0)
  const [pending, setPending] = useState<number | null>(null)
  const [bookmarks, setBookmarks] = useState<Bookmark[]>(book.bookmarks ?? [])
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ fontSize, dark, flow, immersive }))
  }, [fontSize, dark, flow, immersive])

  useEffect(() => {
    let active = true
    let instance: any
    let view: any
    setReady(false)
    ;(async () => {
      const buffer = await bookFile(book.id)
      if (!active) return
      instance = ePub(buffer)
      epubRef.current = instance
      await instance.ready
      const meta = await instance.loaded.metadata
      const navigation = await instance.loaded.navigation
      if (!active || !viewer.current) return
      setToc(navigation?.toc ?? [])
      const patch: Partial<Book> = {}
      if (meta?.title && meta.title !== book.title) patch.title = meta.title
      if (meta?.creator && meta.creator !== book.author) patch.author = meta.creator
      if (Object.keys(patch).length) {
        onMeta(patch)
        void updateBook(book.id, patch)
      }
      view = instance.renderTo(viewer.current, { width: '100%', height: '100%', flow })
      rendition.current = view
      view.themes.fontSize(`${fontSize}%`)
      applyTheme(view, dark)
      // 正文内点击左右区域翻页，移动端横向滑动翻页
      view.hooks.content.register((contents: any) => {
        const doc: Document = contents.document
        let swipeAt = 0
        doc.addEventListener('click', (event: MouseEvent) => {
          if (Date.now() - swipeAt < 400) return
          const target = event.target as HTMLElement | null
          if (target?.closest('a')) return
          if (doc.getSelection()?.toString()) return
          const width = doc.documentElement.clientWidth
          if (event.clientX < width * 0.3) view.prev()
          else if (event.clientX > width * 0.7) view.next()
        })
        let sx = 0, sy = 0
        doc.addEventListener('touchstart', (event: TouchEvent) => {
          sx = event.touches[0].clientX
          sy = event.touches[0].clientY
        }, { passive: true })
        doc.addEventListener('touchend', (event: TouchEvent) => {
          const dx = event.changedTouches[0].clientX - sx
          const dy = event.changedTouches[0].clientY - sy
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
            swipeAt = Date.now()
            if (dx < 0) view.next()
            else view.prev()
          }
        }, { passive: true })
      })
      const startCfi = last.current?.cfi || book.cfi
      await view.display(startCfi || undefined)
      view.on('relocated', (location: any) => {
        const total = instance.spine?.length || 1
        const displayed = location.start.displayed
        const within = displayed?.total ? displayed.page / displayed.total : 0
        const pct = Math.min(1, Math.max(0, (location.start.index + within) / total))
        last.current = { cfi: location.start.cfi, percentage: pct }
        setPercentage(pct)
        void updateBook(book.id, { cfi: location.start.cfi, percentage: pct, lastReadAt: Date.now() })
      })
      view.on('keydown', (event: KeyboardEvent) => {
        if (event.key === 'ArrowRight' || event.key === 'PageDown') view.next()
        if (event.key === 'ArrowLeft' || event.key === 'PageUp') view.prev()
      })
      setReady(true)
      void updateBook(book.id, { lastReadAt: Date.now() })
    })().catch(e => { if (active) setError(message(e)) })
    return () => {
      active = false
      try { view?.destroy() } catch { /* already destroyed */ }
      try { instance?.destroy() } catch { /* already destroyed */ }
    }
    // 切书或切换分页/滚动模式时重建；字号和主题由单独 effect 应用
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, flow])

  useEffect(() => {
    if (ready) rendition.current?.themes.fontSize(`${fontSize}%`)
  }, [fontSize, ready])

  useEffect(() => {
    if (ready && rendition.current) applyTheme(rendition.current, dark)
  }, [dark, ready])

  useEffect(() => {
    if (!ready) return
    const el = viewer.current
    if (!el) return
    const observer = new ResizeObserver(() => {
      try { rendition.current?.resize() } catch { /* not ready */ }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [ready])

  function goto(href: string) {
    rendition.current?.display(href).catch(() => {})
    setPanel(null)
  }

  function seek(pct: number) {
    const instance = epubRef.current
    if (!instance) return
    const total = instance.spine?.length || 1
    const index = Math.min(total - 1, Math.max(0, Math.floor(pct * total)))
    const section = instance.spine.get(index)
    if (section?.href) rendition.current?.display(section.href).catch(() => {})
  }

  function addBookmark() {
    const loc = last.current
    if (!loc) return
    if (bookmarks.some(item => item.cfi === loc.cfi)) return
    const next = [...bookmarks, { id: `${Date.now()}`, cfi: loc.cfi, percentage: loc.percentage, createdAt: Date.now() }]
    setBookmarks(next)
    void updateBook(book.id, { bookmarks: next })
  }

  function removeBookmark(id: string) {
    const next = bookmarks.filter(item => item.id !== id)
    setBookmarks(next)
    void updateBook(book.id, { bookmarks: next })
  }

  async function back() {
    if (last.current) await updateBook(book.id, { ...last.current, lastReadAt: Date.now() })
    onBack()
  }

  const shown = pending ?? percentage
  return <section className={`eb-reader${immersive ? ' is-immersive' : ''}`}>
    <header className="eb-bar">
      <button type="button" className="ghost-button" onClick={() => void back()}>← 书架</button>
      <div className="eb-title"><strong>{book.title}</strong>{book.author && <span>{book.author}</span>}</div>
      <div className="eb-tools">
        <button type="button" className="eb-tool" aria-pressed={panel === 'toc'} onClick={() => setPanel(p => p === 'toc' ? null : 'toc')}>目录</button>
        <button type="button" className="eb-tool" aria-pressed={panel === 'bookmarks'} onClick={() => setPanel(p => p === 'bookmarks' ? null : 'bookmarks')}>书签</button>
        <button type="button" className="eb-tool" onClick={() => setFontSize(v => Math.max(70, v - 10))}>A-</button>
        <span className="eb-size">{fontSize}%</span>
        <button type="button" className="eb-tool" onClick={() => setFontSize(v => Math.min(170, v + 10))}>A+</button>
        <button type="button" className="eb-tool" aria-pressed={dark} onClick={() => setDark(v => !v)}>{dark ? '浅色' : '深色'}</button>
        <button type="button" className="eb-tool" onClick={() => setFlow(v => v === 'paginated' ? 'scrolled-doc' : 'paginated')}>{flow === 'paginated' ? '滚动' : '翻页'}</button>
        <button type="button" className="eb-tool" aria-pressed={immersive} onClick={() => setImmersive(v => !v)}>{immersive ? '退出沉浸' : '沉浸'}</button>
      </div>
    </header>
    {error && <p className="it-error" role="alert">{error}</p>}
    <div className="eb-body">
      {panel === 'toc' && <aside className="eb-toc">
        <div className="eb-toc-head"><strong>目录</strong><button type="button" className="link-button" onClick={() => setPanel(null)}>关闭</button></div>
        {toc.length ? <Toc items={toc} onPick={goto} /> : <p className="eb-muted">这本书没有目录。</p>}
      </aside>}
      {panel === 'bookmarks' && <aside className="eb-toc">
        <div className="eb-toc-head"><strong>书签</strong><button type="button" className="link-button" disabled={!ready} onClick={addBookmark}>添加当前页</button></div>
        {bookmarks.length ? <ul className="eb-toc-list">
          {[...bookmarks].sort((a, b) => b.createdAt - a.createdAt).map(item => <li key={item.id} className="eb-bookmark">
            <button type="button" onClick={() => { rendition.current?.display(item.cfi).catch(() => {}); setPanel(null) }}>
              已读 {Math.round(item.percentage * 100)}% · {time(item.createdAt)}
            </button>
            <button type="button" className="eb-bm-del" aria-label="删除书签" onClick={() => removeBookmark(item.id)}>×</button>
          </li>)}
        </ul> : <p className="eb-muted">还没有书签，点「添加当前页」记录当前位置。</p>}
      </aside>}
      <div className="eb-view" ref={viewer} />
    </div>
    <footer className="eb-foot">
      <button type="button" className="ghost-button" disabled={!ready} onClick={() => rendition.current?.prev()}>上一页</button>
      <input className="eb-range" type="range" min={0} max={1000} value={Math.round(shown * 1000)} aria-label="阅读进度"
        onChange={e => setPending(Number(e.target.value) / 1000)}
        onPointerUp={() => { if (pending != null) { seek(pending); setPending(null) } }}
        onKeyUp={e => {
          if (pending != null && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            seek(pending)
            setPending(null)
          }
        }} />
      <span className="eb-percent">{Math.round(shown * 100)}%</span>
      <button type="button" className="ghost-button" disabled={!ready} onClick={() => rendition.current?.next()}>下一页</button>
    </footer>
  </section>
}
