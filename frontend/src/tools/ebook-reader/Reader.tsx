import { useEffect, useRef, useState } from 'react'
import ePub from 'epubjs'
import { bookFile, updateBook, type Book, type Bookmark } from './library'

interface TocItem { label: string; href: string; subitems?: TocItem[] }
type Flow = 'paginated' | 'scrolled-doc'
type Panel = 'toc' | 'bookmarks' | 'settings' | null
type Theme = 'light' | 'sepia' | 'dark' | 'black'

const THEME_BG: Record<Theme, string> = { light: '#ffffff', sepia: '#f6efe1', dark: '#1f2023', black: '#000000' }
const THEME_NAME: Record<Theme, string> = { light: '浅色', sepia: '米色', dark: '深色', black: '黑色' }
const THEMES: Theme[] = ['light', 'sepia', 'dark', 'black']

const PREFS_KEY = 'toolbox-ebook-prefs'
interface Prefs { fontSize: number; lineHeight: number; padding: number; theme: Theme; flow: Flow; immersive: boolean }

function readPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}')
    const theme: Theme = THEMES.includes(raw.theme) ? raw.theme : raw.dark ? 'dark' : 'light'
    return {
      fontSize: typeof raw.fontSize === 'number' ? raw.fontSize : 100,
      lineHeight: typeof raw.lineHeight === 'number' ? raw.lineHeight : 1.75,
      padding: typeof raw.padding === 'number' ? raw.padding : 5,
      theme,
      flow: raw.flow === 'scrolled-doc' ? 'scrolled-doc' : 'paginated',
      immersive: Boolean(raw.immersive),
    }
  } catch {
    return { fontSize: 100, lineHeight: 1.75, padding: 5, theme: 'light', flow: 'paginated', immersive: false }
  }
}

const message = (e: unknown) => e instanceof Error ? e.message : '电子书打开失败，请确认文件是有效的 EPUB。'
const time = (n: number) => new Date(n).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })

function applyTheme(view: any, theme: Theme, lineHeight: number, padding: number) {
  const palette = {
    light: { fg: '#1f2328', bg: '#ffffff', link: '#2563eb', sel: '#d7e5ff' },
    sepia: { fg: '#4a3f30', bg: '#f6efe1', link: '#9a5b2b', sel: '#e8d9bd' },
    dark: { fg: '#e6e7e9', bg: '#1f2023', link: '#8bb4ff', sel: '#3a4a68' },
    black: { fg: '#d0d0d0', bg: '#000000', link: '#7ea6ff', sel: '#2a3550' },
  }[theme]
  view.themes.register('toolbox', {
    body: {
      color: palette.fg,
      background: palette.bg,
      'line-height': String(lineHeight),
      padding: `0 ${padding}%`,
      'box-sizing': 'border-box',
      'color-scheme': theme === 'dark' || theme === 'black' ? 'dark' : 'light',
    },
    a: { color: palette.link },
    '::selection': { background: palette.sel },
  })
  view.themes.select('toolbox')
}

function Toc({ items, depth = 0, current, onPick }: { items: TocItem[]; depth?: number; current?: string; onPick: (href: string) => void }) {
  return <ul className="eb-toc-list">
    {items.map((item, i) => {
      const active = Boolean(current) && item.href.split('#')[0] === current?.split('#')[0]
      return <li key={`${depth}-${i}`} style={{ paddingLeft: depth * 12 }}>
        <button type="button" className={active ? 'is-current' : undefined} onClick={() => onPick(item.href)}>{item.label?.trim() || '未命名章节'}</button>
        {item.subitems?.length ? <Toc items={item.subitems} depth={depth + 1} current={current} onPick={onPick} /> : null}
      </li>
    })}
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
  const [lineHeight, setLineHeight] = useState(initial.lineHeight)
  const [padding, setPadding] = useState(initial.padding)
  const [theme, setTheme] = useState<Theme>(initial.theme)
  const [flow, setFlow] = useState<Flow>(initial.flow)
  const [immersive, setImmersive] = useState(initial.immersive)
  const [percentage, setPercentage] = useState(book.percentage ?? 0)
  const [pending, setPending] = useState<number | null>(null)
  const [bookmarks, setBookmarks] = useState<Bookmark[]>(book.bookmarks ?? [])
  const [currentHref, setCurrentHref] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ fontSize, lineHeight, padding, theme, flow, immersive }))
  }, [fontSize, lineHeight, padding, theme, flow, immersive])

  useEffect(() => {
    let active = true
    let instance: any
    let view: any
    setReady(false)
    setLoading(true)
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
      // 宽屏双栏：阅读区足够宽时并排两页，窄屏保持单栏，避免每栏过窄
      view = instance.renderTo(viewer.current, { width: '100%', height: '100%', flow, spread: 'auto', minSpreadWidth: 900 })
      rendition.current = view
      view.themes.fontSize(`${fontSize}%`)
      applyTheme(view, theme, lineHeight, padding)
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
        setCurrentHref(location.start.href || '')
        void updateBook(book.id, { cfi: location.start.cfi, percentage: pct, lastReadAt: Date.now() })
      })
      view.on('keydown', (event: KeyboardEvent) => {
        if (event.key === 'ArrowRight' || event.key === 'PageDown') view.next()
        if (event.key === 'ArrowLeft' || event.key === 'PageUp') view.prev()
      })
      setReady(true)
      setLoading(false)
      void updateBook(book.id, { lastReadAt: Date.now() })
    })().catch(e => {
      if (!active) return
      setError(message(e))
      setLoading(false)
    })
    return () => {
      active = false
      try { view?.destroy() } catch { /* already destroyed */ }
      try { instance?.destroy() } catch { /* already destroyed */ }
    }
    // 切书或切换分页/滚动模式时重建；字号、行距、边距、主题由单独 effect 应用
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, flow])

  useEffect(() => {
    if (ready) rendition.current?.themes.fontSize(`${fontSize}%`)
  }, [fontSize, ready])

  useEffect(() => {
    if (ready && rendition.current) applyTheme(rendition.current, theme, lineHeight, padding)
  }, [theme, lineHeight, padding, ready])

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

  // 外层快捷键：Esc 关闭面板，F 切换沉浸
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null
      if (target && /input|textarea|select/i.test(target.tagName)) return
      if (event.key === 'Escape') setPanel(null)
      if (event.key === 'f' || event.key === 'F') setImmersive(v => !v)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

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
  // 沉浸模式下整套阅读器界面跟随阅读主题；退出沉浸或离开阅读器后由组件样式自动恢复系统主题
  return <section className={`eb-reader${immersive ? ' is-immersive' : ''}`} data-eb-theme={theme}>
    <header className="eb-bar">
      <button type="button" className="ghost-button" onClick={() => void back()}>← 书架</button>
      <div className="eb-title"><strong>{book.title}</strong>{book.author && <span>{book.author}</span>}</div>
      <div className="eb-tools">
        <button type="button" className="eb-tool" aria-pressed={panel === 'toc'} onClick={() => setPanel(p => p === 'toc' ? null : 'toc')}>目录</button>
        <button type="button" className="eb-tool" aria-pressed={panel === 'bookmarks'} onClick={() => setPanel(p => p === 'bookmarks' ? null : 'bookmarks')}>书签</button>
        <button type="button" className="eb-tool" aria-pressed={panel === 'settings'} onClick={() => setPanel(p => p === 'settings' ? null : 'settings')}>设置</button>
        <button type="button" className="eb-tool" onClick={() => setFlow(v => v === 'paginated' ? 'scrolled-doc' : 'paginated')}>{flow === 'paginated' ? '滚动' : '翻页'}</button>
        <button type="button" className="eb-tool" aria-pressed={immersive} onClick={() => setImmersive(v => !v)}>{immersive ? '退出沉浸' : '沉浸'}</button>
      </div>
    </header>
    {error && <p className="it-error" role="alert">{error}</p>}
    <div className="eb-body">
      {panel === 'toc' && <aside className="eb-toc">
        <div className="eb-toc-head"><strong>目录</strong><button type="button" className="link-button" onClick={() => setPanel(null)}>关闭</button></div>
        {toc.length ? <Toc items={toc} current={currentHref} onPick={goto} /> : <p className="eb-muted">这本书没有目录。</p>}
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
      {panel === 'settings' && <aside className="eb-toc eb-settings">
        <div className="eb-toc-head"><strong>阅读设置</strong><button type="button" className="link-button" onClick={() => setPanel(null)}>关闭</button></div>
        <div className="eb-settings-body">
          <div className="eb-setting"><span>字号</span>
            <div className="eb-choices">
              <button type="button" className="eb-tool" onClick={() => setFontSize(v => Math.max(70, v - 10))}>A-</button>
              <span className="eb-size">{fontSize}%</span>
              <button type="button" className="eb-tool" onClick={() => setFontSize(v => Math.min(170, v + 10))}>A+</button>
            </div>
          </div>
          <div className="eb-setting"><span>行距</span>
            <div className="eb-choices">
              {[1.5, 1.75, 2].map(v => <button key={v} type="button" className="eb-tool" aria-pressed={lineHeight === v} onClick={() => setLineHeight(v)}>{v === 1.5 ? '紧凑' : v === 1.75 ? '标准' : '宽松'}</button>)}
            </div>
          </div>
          <div className="eb-setting"><span>页边距</span>
            <div className="eb-choices">
              {[2, 5, 9].map(v => <button key={v} type="button" className="eb-tool" aria-pressed={padding === v} onClick={() => setPadding(v)}>{v === 2 ? '窄' : v === 5 ? '标准' : '宽'}</button>)}
            </div>
          </div>
          <div className="eb-setting"><span>主题</span>
            <div className="eb-choices">
              {THEMES.map(t => <button key={t} type="button" className="eb-tool eb-theme" aria-pressed={theme === t} onClick={() => setTheme(t)}>
                <i style={{ background: THEME_BG[t] }} />{THEME_NAME[t]}
              </button>)}
            </div>
          </div>
        </div>
      </aside>}
      <div className="eb-view" ref={viewer} style={{ background: THEME_BG[theme] }}>
        {loading && <div className="eb-loading">正在打开电子书…</div>}
      </div>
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
