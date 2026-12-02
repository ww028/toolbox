import { useEffect, useRef, useState } from 'react'
import ePub from 'epubjs'
import { bookFile, updateBook, type Book } from './library'

interface TocItem { label: string; href: string; subitems?: TocItem[] }

const message = (e: unknown) => e instanceof Error ? e.message : '电子书打开失败，请确认文件是有效的 EPUB。'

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
  const last = useRef<{ cfi: string; percentage: number } | null>(null)
  const [toc, setToc] = useState<TocItem[]>([])
  const [tocOpen, setTocOpen] = useState(false)
  const [fontSize, setFontSize] = useState(100)
  const [dark, setDark] = useState(false)
  const [percentage, setPercentage] = useState(book.percentage ?? 0)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let active = true
    let instance: any
    let view: any
    ;(async () => {
      const buffer = await bookFile(book.id)
      if (!active) return
      instance = ePub(buffer)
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
      view = instance.renderTo(viewer.current, { width: '100%', height: '100%', flow: 'paginated' })
      rendition.current = view
      view.themes.fontSize(`${fontSize}%`)
      applyTheme(view, dark)
      await view.display(book.cfi || undefined)
      view.on('relocated', (location: any) => {
        const total = instance.spine?.length || 1
        const displayed = location.start.displayed
        const within = displayed?.total ? displayed.page / displayed.total : 0
        const pct = Math.min(1, Math.max(0, (location.start.index + within) / total))
        last.current = { cfi: location.start.cfi, percentage: pct }
        setPercentage(pct)
        void updateBook(book.id, { cfi: location.start.cfi, percentage: pct })
      })
      view.on('keydown', (event: KeyboardEvent) => {
        if (event.key === 'ArrowRight' || event.key === 'PageDown') view.next()
        if (event.key === 'ArrowLeft' || event.key === 'PageUp') view.prev()
      })
      setReady(true)
    })().catch(e => { if (active) setError(message(e)) })
    return () => {
      active = false
      try { view?.destroy() } catch { /* already destroyed */ }
      try { instance?.destroy() } catch { /* already destroyed */ }
    }
    // 切书时重建；字号和主题由单独 effect 应用
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id])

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
    setTocOpen(false)
  }

  async function back() {
    if (last.current) await updateBook(book.id, last.current)
    onBack()
  }

  return <section className="eb-reader">
    <header className="eb-bar">
      <button type="button" className="ghost-button" onClick={() => void back()}>← 书架</button>
      <div className="eb-title"><strong>{book.title}</strong>{book.author && <span>{book.author}</span>}</div>
      <div className="eb-tools">
        <button type="button" className="eb-tool" aria-pressed={tocOpen} onClick={() => setTocOpen(v => !v)}>目录</button>
        <button type="button" className="eb-tool" onClick={() => setFontSize(v => Math.max(70, v - 10))}>A-</button>
        <span className="eb-size">{fontSize}%</span>
        <button type="button" className="eb-tool" onClick={() => setFontSize(v => Math.min(170, v + 10))}>A+</button>
        <button type="button" className="eb-tool" onClick={() => setDark(v => !v)}>{dark ? '浅色' : '深色'}</button>
      </div>
    </header>
    {error && <p className="it-error" role="alert">{error}</p>}
    <div className="eb-body">
      {tocOpen && <aside className="eb-toc">
        <div className="eb-toc-head"><strong>目录</strong><button type="button" className="link-button" onClick={() => setTocOpen(false)}>关闭</button></div>
        {toc.length ? <Toc items={toc} onPick={goto} /> : <p className="eb-muted">这本书没有目录。</p>}
      </aside>}
      <div className="eb-view" ref={viewer} />
    </div>
    <footer className="eb-foot">
      <button type="button" className="ghost-button" disabled={!ready} onClick={() => rendition.current?.prev()}>上一页</button>
      <div className="eb-progress"><div style={{ width: `${Math.round(percentage * 100)}%` }} /></div>
      <span className="eb-percent">{Math.round(percentage * 100)}%</span>
      <button type="button" className="ghost-button" disabled={!ready} onClick={() => rendition.current?.next()}>下一页</button>
    </footer>
  </section>
}
