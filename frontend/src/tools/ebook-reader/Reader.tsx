import { useEffect, useRef, useState } from 'react'
import ePub, { EpubCFI } from 'epubjs'
import { isLocalMode } from '@/lib/repo'
import { downloadText, safeFilename } from '@/lib/download'
import AiColumn from './AiColumn'
import { useAiReading, type AiRuntime } from './ai/useAiReading'
import { useSyncScroll } from './ai/syncScroll'
import { PROMPT_VERSIONS, type AiProfile } from './ai/prompt'
import { clearAllTranslations } from './ai/cache'
import {
  AI_NOTICE_VERSION, DEFAULT_MODEL, forgetKeyForBase, getKeyForBase, hasKeyForBase, hostOf,
  isConsentValid, isUsableBaseUrl, loadConsent, loadLocalSettings, normalizeBaseUrl,
  saveConsent, saveKeyForBase, saveLocalSettings, type AiConsent, type LocalAiSettings,
} from './ai/settings'
import { applyTheme, THEME_BG, THEME_NAME, THEMES, type Flow, type Theme } from './theme'
import { bookFile, updateBook, type Annotation, type AnnotationColor, type Book, type Bookmark } from './library'

interface TocItem { label: string; href: string; subitems?: TocItem[] }
type Panel = 'toc' | 'bookmarks' | 'annotations' | 'settings' | null

interface ServerAiConfig {
  enabled: boolean
  model?: string
  promptVersion?: string
  recipientHost?: string
  serviceId?: string
  profiles?: Record<string, {
    model?: string
    promptVersion?: string
    serviceId?: string
  }>
}

interface PopoverState {
  mode: 'new' | 'edit'
  step: 'actions' | 'editor'
  id?: string
  cfi: string
  text: string
  color: AnnotationColor
  note: string
  x: number
  y: number
  placement: 'above' | 'below'
}

const AI_SPLIT_MIN_WIDTH = 800

const PREFS_KEY = 'toolbox-ebook-prefs'
interface Prefs { fontSize: number; lineHeight: number; padding: number; theme: Theme; flow: Flow; immersive: boolean; ai: boolean }

function readPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}')
    const theme: Theme = THEMES.includes(raw.theme) ? raw.theme : raw.dark ? 'dark' : 'light'
    const ai = raw.ai === true
    const flow: Flow = raw.flow === 'scrolled-doc' ? 'scrolled-doc' : 'paginated'
    return {
      fontSize: typeof raw.fontSize === 'number' ? raw.fontSize : 100,
      lineHeight: typeof raw.lineHeight === 'number' ? raw.lineHeight : 1.75,
      padding: typeof raw.padding === 'number' ? raw.padding : 5,
      theme,
      // AI 只支持翻页；恢复时首屏就归一化，避免先闪滚动 + AI
      flow: ai && flow === 'scrolled-doc' ? 'paginated' : flow,
      immersive: Boolean(raw.immersive),
      ai,
    }
  } catch {
    return { fontSize: 100, lineHeight: 1.75, padding: 5, theme: 'light', flow: 'paginated', immersive: false, ai: false }
  }
}

const message = (e: unknown) => e instanceof Error ? e.message : '电子书打开失败，请确认文件是有效的 EPUB。'
const time = (n: number) => new Date(n).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
const COLOR_LABEL: Record<AnnotationColor, string> = { yellow: '黄色', green: '绿色', blue: '蓝色' }
/** 已读百分比统一保留两位小数，长篇书籍也能看到变化 */
const percentText = (value: number) => (Math.min(1, Math.max(0, value)) * 100).toFixed(2)

/** 未显式选过模式时：中文（含文言）默认助读，其他语言默认翻译；缺少语言信息时保持现有文言行为 */
function inferAiProfile(language: string | undefined): AiProfile {
  const lang = (language || '').trim().toLowerCase()
  if (!lang) return 'wenyan'
  return lang.startsWith('zh') ? 'wenyan' : 'translate'
}

/** 全书页码按 epub.js locations 划分，每 600 字一个位置；字体变化不影响总数 */
const LOCATION_BREAK = 600
const locationsKey = (book: Book) => `toolbox-ebook-locations:v1:${book.id}:${book.size}:${book.addedAt}:${LOCATION_BREAK}`

function readLocations(book: Book): string | null {
  try { return localStorage.getItem(locationsKey(book)) } catch { return null }
}

function saveLocations(book: Book, json: string) {
  try { localStorage.setItem(locationsKey(book), json) } catch { /* 配额不足时忽略 */ }
}

/** 没有 nav/NCX 的 EPUB：按章节标题生成的兜底目录，按书缓存 */
const fallbackTocKey = (book: Book) => `toolbox-ebook-toc:v1:${book.id}:${book.size}:${book.addedAt}`

function readFallbackToc(book: Book): TocItem[] | null {
  try {
    const raw = localStorage.getItem(fallbackTocKey(book))
    if (!raw) return null
    const items = JSON.parse(raw) as TocItem[]
    if (!Array.isArray(items)) return null
    const valid = items.filter(item => item && typeof item.label === 'string' && typeof item.href === 'string')
    return valid.length ? valid : null
  } catch { return null }
}

function saveFallbackToc(book: Book, items: TocItem[]) {
  try { localStorage.setItem(fallbackTocKey(book), JSON.stringify(items)) } catch { /* 配额不足时忽略 */ }
}

const ANNO_COLORS: Record<AnnotationColor, { hex: string; name: string }> = {
  yellow: { hex: '#f2c94c', name: '黄色标记' },
  green: { hex: '#6fcf97', name: '绿色标记' },
  blue: { hex: '#7cc4ff', name: '蓝色标记' },
}
const ANNO_TYPES = Object.keys(ANNO_COLORS) as AnnotationColor[]

function annoStyles(theme: Theme, color: AnnotationColor) {
  const dark = theme === 'dark' || theme === 'black'
  return {
    fill: ANNO_COLORS[color].hex,
    'fill-opacity': dark ? '0.2' : '0.32',
    'mix-blend-mode': dark ? 'screen' : 'multiply',
  }
}

/** 标记存的是 CFI Range，跳转需要起点 CFI，否则 epub.js 不会移动分页位置 */
function pointCfi(cfi: string): string {
  try {
    const parsed = new EpubCFI(cfi) as any
    if (parsed.range && parsed.start) {
      return `epubcfi(${parsed.segmentString(parsed.base)}!${parsed.segmentString(parsed.path)}${parsed.segmentString(parsed.start)})`
    }
  } catch { /* 非标准 CFI 原样返回 */ }
  return cfi
}

/** 重放全部标记；先移除同 CFI 的旧标记，避免同一位置重复叠加 */
function paintAnnotations(view: any, list: Annotation[], theme: Theme) {
  if (!view?.annotations) return
  list.forEach(item => {
    try {
      view.annotations.remove(item.cfi, 'highlight')
      view.annotations.highlight(item.cfi, { id: item.id }, undefined, `eb-ann-${item.color}`, annoStyles(theme, item.color))
    } catch { /* 失效 CFI 跳过，不影响其他标记 */ }
  })
}

/** 把 CFI 定位到 .eb-view 坐标系，用于点开已有标记时摆放编辑弹层 */
function locateCfi(view: any, viewerEl: HTMLElement | null, cfi: string) {
  const vr = viewerEl?.getBoundingClientRect()
  if (!vr) return null
  const contentsList: any[] = view?.getContents?.() ?? []
  for (const contents of contentsList) {
    try {
      const range = contents.range(cfi)
      const rect = range?.getBoundingClientRect()
      if (!rect || (!rect.width && !rect.height)) continue
      const frame = contents.window?.frameElement as HTMLElement | null
      const fr = frame?.getBoundingClientRect()
      if (!fr) continue
      return {
        x: fr.left - vr.left + rect.left + rect.width / 2,
        top: fr.top - vr.top + rect.top,
        bottom: fr.top - vr.top + rect.bottom,
      }
    } catch { /* 忽略无效范围 */ }
  }
  return null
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
  const body = useRef<HTMLDivElement>(null)
  const pane = useRef<HTMLDivElement>(null)
  const aiBody = useRef<HTMLDivElement>(null)
  const rendition = useRef<any>(null)
  const epubRef = useRef<any>(null)
  const last = useRef<{ cfi: string; percentage: number } | null>(null)
  const lastLocation = useRef<any>(null)
  const initial = useRef<Prefs>(readPrefs()).current
  const [toc, setToc] = useState<TocItem[]>([])
  /** 目录为空时按章节标题生成兜底目录的进度；null 表示未在生成 */
  const [tocProgress, setTocProgress] = useState<{ done: number; total: number } | null>(null)
  const fallbackTocSource = useRef<{ book: Book; instance: any } | null>(null)
  const fallbackTocBusy = useRef(false)
  const fallbackTocRun = useRef(0)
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
  const [annotations, setAnnotations] = useState<Annotation[]>(book.annotations ?? [])
  const [popover, setPopover] = useState<PopoverState | null>(null)
  const annotationsRef = useRef(annotations)
  const popoverRef = useRef<PopoverState | null>(popover)
  const themeRef = useRef(theme)
  /** 最近一次在弹层上按下的时间：点弹层会让 iframe 选区失效，需暂缓自动关闭 */
  const holdRef = useRef(0)
  annotationsRef.current = annotations
  popoverRef.current = popover
  themeRef.current = theme
  const [currentHref, setCurrentHref] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [chapterPage, setChapterPage] = useState({ page: 0, total: 0 })
  const [bookPage, setBookPage] = useState({ page: 0, total: 0 })
  const locationsReady = useRef(false)
  const [aiMode, setAiMode] = useState(initial.ai)
  /** AI 阅读模式：文言助读或外语翻译；按书记住，未选过时按语言推断 */
  const [aiProfile, setAiProfile] = useState<AiProfile>(() => book.aiProfile ?? inferAiProfile(book.language))
  const profilePickedRef = useRef(Boolean(book.aiProfile))
  /** 书籍正文的字体族：译文栏跟随它，避免左右两边字重与字面大小观感不一致 */
  const [aiFontFamily, setAiFontFamily] = useState('')
  const [isNarrow, setIsNarrow] = useState(false)
  const appliedSpread = useRef<'none' | 'auto' | ''>('')
  const aiModeRef = useRef(aiMode)
  aiModeRef.current = aiMode
  const aiNarrowRef = useRef(false)
  aiNarrowRef.current = aiMode && isNarrow

  const [localAi, setLocalAi] = useState<LocalAiSettings>(() => loadLocalSettings())
  const [consent, setConsent] = useState<AiConsent | null>(() => loadConsent())
  const [keyTick, setKeyTick] = useState(0)
  const [aiKeyInput, setAiKeyInput] = useState('')
  const [aiSaved, setAiSaved] = useState('')
  const [cacheNote, setCacheNote] = useState('')
  const [serverAi, setServerAi] = useState<ServerAiConfig | null>(null)
  const [serverAiError, setServerAiError] = useState('')

  const apiKey = (() => { void keyTick; return getKeyForBase(localAi.baseUrl) })()
  const profileVersion = PROMPT_VERSIONS[aiProfile]
  const serverProfile = serverAi?.profiles?.[aiProfile]
  const serverHasProfiles = Boolean(serverAi?.profiles)
  const runtime: AiRuntime = isLocalMode
    ? {
      mode: 'local',
      profile: aiProfile,
      ready: true,
      enabled: isUsableBaseUrl(localAi.baseUrl) && Boolean(localAi.model.trim()) && Boolean(apiKey),
      reason: !isUsableBaseUrl(localAi.baseUrl)
        ? '服务地址不合法'
        : !apiKey ? '请先在设置中填写翻译服务的 API Key' : '请填写模型名',
      recipient: hostOf(localAi.baseUrl),
      serviceId: localAi.baseUrl,
      model: localAi.model,
      promptVersion: profileVersion,
      baseUrl: localAi.baseUrl,
      apiKey,
    }
    : {
      mode: 'server',
      profile: aiProfile,
      ready: Boolean(serverAi) || Boolean(serverAiError),
      enabled: Boolean(serverAi?.enabled) && (serverHasProfiles ? Boolean(serverProfile) : aiProfile === 'wenyan'),
      reason: serverAiError || (serverAi && !serverAi.enabled
        ? 'AI 阅读未配置'
        : serverHasProfiles && !serverProfile ? '服务端未提供该阅读模式' : ''),
      recipient: serverAi?.recipientHost ?? '',
      serviceId: serverProfile?.serviceId ?? (aiProfile === 'wenyan' ? serverAi?.serviceId : '') ?? '',
      model: serverProfile?.model ?? (aiProfile === 'wenyan' ? serverAi?.model : '') ?? '',
      promptVersion: serverProfile?.promptVersion ?? (aiProfile === 'wenyan' ? serverAi?.promptVersion : undefined) ?? profileVersion,
    }
  const consentOk = isConsentValid(consent, {
    mode: runtime.mode,
    recipient: runtime.recipient,
    serviceId: runtime.serviceId || undefined,
  })

  const { reset: resetSync } = useSyncScroll(pane, aiBody, aiMode && isNarrow)
  const ai = useAiReading({
    book,
    enabled: aiMode,
    ready,
    epub: epubRef.current,
    rendition: rendition.current,
    viewerEl: viewer.current,
    fontSize,
    lineHeight,
    padding,
    theme,
    isNarrow,
    runtime,
    consentOk,
    onPageChange: resetSync,
  })
  const aiRef = useRef(ai)
  aiRef.current = ai

  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ fontSize, lineHeight, padding, theme, flow, immersive, ai: aiMode }))
  }, [fontSize, lineHeight, padding, theme, flow, immersive, aiMode])

  useEffect(() => {
    if (isLocalMode) return
    let active = true
    fetch('/api/v1/ai/config', { credentials: 'same-origin' })
      .then(async res => {
        if (!res.ok) {
          throw new Error(res.status === 401
            ? '请先登录后再使用 AI 阅读'
            : res.status === 503 ? '登录能力未启用，AI 阅读不可用' : 'AI 配置读取失败')
        }
        return res.json() as Promise<ServerAiConfig>
      })
      .then(config => {
        if (!active) return
        setServerAi(config)
        setServerAiError('')
      })
      .catch(err => {
        if (active) setServerAiError(err instanceof Error ? err.message : 'AI 配置读取失败')
      })
    return () => { active = false }
  }, [])

  // AI 分栏断点只看阅读区实际宽度，不用视口宽度
  useEffect(() => {
    if (!aiMode) { setIsNarrow(false); return }
    const el = body.current
    if (!el) return
    const check = () => setIsNarrow(el.clientWidth > 0 && el.clientWidth < AI_SPLIT_MIN_WIDTH)
    check()
    const observer = new ResizeObserver(check)
    observer.observe(el)
    return () => observer.disconnect()
  }, [aiMode])

  useEffect(() => {
    resetSync()
  }, [aiMode, isNarrow, resetSync])

  useEffect(() => {
    let active = true
    let instance: any
    let view: any
    let locationsTimer: ReturnType<typeof setTimeout> | undefined
    setReady(false)
    setLoading(true)
    locationsReady.current = false
    setBookPage({ page: 0, total: 0 })
    // 切书时中止上一轮目录生成，避免把结果写到新书
    fallbackTocSource.current = null
    fallbackTocBusy.current = false
    fallbackTocRun.current += 1
    setTocProgress(null)
    ;(async () => {
      const buffer = await bookFile(book.id)
      if (!active) return
      instance = ePub(buffer)
      epubRef.current = instance
      await instance.ready
      const meta = await instance.loaded.metadata
      const navigation = await instance.loaded.navigation
      if (!active || !viewer.current) return
      const cachedLocations = readLocations(book)
      if (cachedLocations) {
        try {
          instance.locations.load(cachedLocations)
          locationsReady.current = true
        } catch {
          locationsReady.current = false
        }
      }
      // 有 nav/NCX 时用书里的目录；没有时读缓存，未缓存则等首次打开目录再按章节标题生成
      const navToc: TocItem[] = navigation?.toc ?? []
      const cachedToc = navToc.length ? null : readFallbackToc(book)
      setToc(navToc.length ? navToc : cachedToc ?? [])
      if (navToc.length === 0 && !cachedToc) fallbackTocSource.current = { book, instance }
      const patch: Partial<Book> = {}
      if (meta?.title && meta.title !== book.title) patch.title = meta.title
      if (meta?.creator && meta.creator !== book.author) patch.author = meta.creator
      const language = (meta?.language || '').trim()
      if (language && language !== book.language) patch.language = language
      if (Object.keys(patch).length) {
        onMeta(patch)
        void updateBook(book.id, patch)
      }
      // 旧书没有 dc:language：读到元数据后补一次推断；用户手动选过模式就不再覆盖
      if (!profilePickedRef.current && language) setAiProfile(inferAiProfile(language))
      // 宽屏双栏：阅读区足够宽时并排两页，窄屏保持单栏；AI 模式首帧就必须是单页
      view = instance.renderTo(viewer.current, {
        width: '100%', height: '100%', flow,
        spread: aiModeRef.current ? 'none' : 'auto',
        minSpreadWidth: 900,
      })
      rendition.current = view
      appliedSpread.current = aiModeRef.current ? 'none' : 'auto'
      view.themes.fontSize(`${fontSize}%`)
      applyTheme(view, theme, lineHeight, padding, flow)
      // 正文内点击左右区域翻页，移动端横向滑动翻页；选中文字时弹出标记操作条
      view.hooks.content.register((contents: any) => {
        const doc: Document = contents.document
        let swipeAt = 0
        let selectionAt = 0
        let selTimer: ReturnType<typeof setTimeout> | undefined
        let touchX = 0
        let touchY = 0

        // 上下布局时，iframe 内的纵向滚轮/触摸也要驱动原文窗口；
        // 有选区时不拦截，避免影响选字与批注
        doc.addEventListener('wheel', (event: WheelEvent) => {
          const scroller = pane.current
          if (!aiNarrowRef.current || !scroller || Math.abs(event.deltaY) < 1) return
          if (doc.getSelection()?.toString()) return
          event.preventDefault()
          scroller.scrollTop += event.deltaY
        }, { passive: false })

        // 选区清空时只关闭「选颜色」操作条，编辑中的批注弹层不受影响；
        // 刚在弹层上按过鼠标时也暂不关闭，避免点击颜色前弹层先被卸载
        const closeActions = () => {
          if (Date.now() - holdRef.current < 800) return
          if (popoverRef.current?.step === 'actions') setPopover(null)
        }

        const readSelection = () => {
          const selection = doc.getSelection()
          const text = selection?.toString().trim() ?? ''
          if (!selection || selection.isCollapsed || !text) {
            closeActions()
            return
          }
          try {
            const range = selection.getRangeAt(0)
            const cfi = contents.cfiFromRange(range)
            const rect = range.getBoundingClientRect()
            const frame = contents.window?.frameElement as HTMLElement | null
            const vr = viewer.current?.getBoundingClientRect()
            const fr = frame?.getBoundingClientRect()
            if (!cfi || !rect || !vr || !fr) return
            const top = fr.top - vr.top + rect.top
            const bottom = fr.top - vr.top + rect.bottom
            const placement: 'above' | 'below' = top > 130 ? 'above' : 'below'
            const half = 130
            const x = Math.max(half, Math.min(Math.max(vr.width, half * 2) - half, fr.left - vr.left + rect.left + rect.width / 2))
            selectionAt = Date.now()
            setPopover(current => current?.step === 'editor' ? current : {
              mode: 'new', step: 'actions', cfi,
              text: text.slice(0, 300), color: 'yellow', note: '',
              x, y: placement === 'above' ? top : bottom, placement,
            })
          } catch { /* 跨节点等异常忽略 */ }
        }

        doc.addEventListener('selectionchange', () => {
          clearTimeout(selTimer)
          selTimer = setTimeout(readSelection, 250)
        })
        doc.addEventListener('mouseup', () => {
          clearTimeout(selTimer)
          selTimer = setTimeout(readSelection, 60)
        })
        doc.addEventListener('touchend', () => {
          clearTimeout(selTimer)
          selTimer = setTimeout(readSelection, 180)
        })

        doc.addEventListener('click', (event: MouseEvent) => {
          if (Date.now() - swipeAt < 400) return
          if (Date.now() - selectionAt < 400) return
          if (popoverRef.current) { setPopover(null); return }
          const target = event.target as HTMLElement | null
          if (target?.closest('a')) return
          if (doc.getSelection()?.toString()) return
          // 高亮 SVG 层不能开 pointer-events（会影响选区），这里按点击坐标命中已有标记
          for (const item of annotationsRef.current) {
            try {
              const range = contents.range(item.cfi)
              const rects = Array.from(range?.getClientRects?.() ?? []) as DOMRect[]
              const hit = rects.find(r => event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom)
              if (!hit) continue
              const fr = contents.window?.frameElement?.getBoundingClientRect()
              const vr = viewer.current?.getBoundingClientRect()
              if (fr && vr) {
                showAnnotationEditor(item, {
                  x: fr.left - vr.left + hit.left + hit.width / 2,
                  top: fr.top - vr.top + hit.top,
                  bottom: fr.top - vr.top + hit.bottom,
                })
              }
              return
            } catch { /* 跳过无效 CFI */ }
          }
          // 分页模式下 iframe 宽度是整章所有页的总宽，点击区域必须按可见阅读区宽度计算
          const width = viewer.current?.clientWidth || doc.documentElement.clientWidth
          if (event.clientX < width * 0.3) view.prev()
          else if (event.clientX > width * 0.7) view.next()
        })
        doc.addEventListener('touchstart', (event: TouchEvent) => {
          touchX = event.touches[0].clientX
          touchY = event.touches[0].clientY
        }, { passive: true })
        doc.addEventListener('touchmove', (event: TouchEvent) => {
          const scroller = pane.current
          if (!aiNarrowRef.current || !scroller) return
          if (doc.getSelection()?.toString()) return
          const dx = event.touches[0].clientX - touchX
          const dy = event.touches[0].clientY - touchY
          if (Math.abs(dy) <= Math.abs(dx) || Math.abs(dy) < 2) return
          event.preventDefault()
          scroller.scrollTop -= dy
          touchX = event.touches[0].clientX
          touchY = event.touches[0].clientY
        }, { passive: false })
        doc.addEventListener('touchend', (event: TouchEvent) => {
          if (doc.getSelection()?.toString()) return
          const dx = event.changedTouches[0].clientX - touchX
          const dy = event.changedTouches[0].clientY - touchY
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
            swipeAt = Date.now()
            if (dx < 0) view.next()
            else view.prev()
          }
        }, { passive: true })
      })
      const startCfi = last.current?.cfi || book.cfi
      // relocated 必须在首次 display 前订阅，否则首屏位置不会进入 AI 调度
      view.on('relocated', (location: any) => {
        setPopover(null)
        lastLocation.current = location
        const total = instance.spine?.length || 1
        const displayed = location.start.displayed
        const within = displayed?.total ? displayed.page / displayed.total : 0
        const spinePct = Math.min(1, Math.max(0, (location.start.index + within) / total))
        const loc = typeof location.start.location === 'number' ? location.start.location : null
        const pct = locationsReady.current && loc != null
          ? (instance.locations.percentageFromLocation(loc) ?? spinePct)
          : spinePct
        last.current = { cfi: location.start.cfi, percentage: pct }
        setPercentage(pct)
        setBookPage(locationsReady.current && loc != null
          ? { page: loc + 1, total: instance.locations.total + 1 }
          : { page: 0, total: 0 })
        setChapterPage({ page: displayed?.page ?? 0, total: displayed?.total ?? 0 })
        setCurrentHref(location.start.href || '')
        void updateBook(book.id, { cfi: location.start.cfi, percentage: pct, lastReadAt: Date.now() })
        aiRef.current.onLocation(location)
      })
      view.on('rendered', () => paintAnnotations(view, annotationsRef.current, themeRef.current))
      view.on('markClicked', (cfiRange: string) => {
        const item = annotationsRef.current.find(a => a.cfi === cfiRange)
        if (!item) return
        const pos = locateCfi(view, viewer.current, cfiRange)
        showAnnotationEditor(item, pos ? { x: pos.x, top: pos.top, bottom: pos.bottom } : undefined)
      })
      viewer.current?.querySelector('.epub-container')?.addEventListener('scroll', () => setPopover(null), { passive: true })
      view.on('keydown', (event: KeyboardEvent) => {
        if (event.key === 'ArrowRight' || event.key === 'PageDown') view.next()
        if (event.key === 'ArrowLeft' || event.key === 'PageUp') view.prev()
      })
      await view.display(startCfi || undefined)
      if (!active) return
      paintAnnotations(view, annotationsRef.current, themeRef.current)
      setReady(true)
      setLoading(false)
      void updateBook(book.id, { lastReadAt: Date.now() })

      // 全书页码按 locations 计算；首次在后台生成并缓存，不阻塞阅读
      if (!locationsReady.current) {
        locationsTimer = setTimeout(() => {
          // epub.js 默认每章暂停 100ms；长篇小说会拖到几十秒，这里改为让出事件循环即可
          instance.locations.pause = 0
          instance.locations.generate(LOCATION_BREAK).then(() => {
            if (!active) return
            locationsReady.current = true
            saveLocations(book, instance.locations.save())
            const cfi = last.current?.cfi
            if (!cfi) return
            let loc = -1
            try { loc = instance.locations.locationFromCfi(cfi) } catch { /* 位置未生成 */ }
            if (loc < 0) return
            const pct = instance.locations.percentageFromLocation(loc) ?? 0
            if (last.current) last.current = { ...last.current, percentage: pct }
            setPercentage(pct)
            setBookPage({ page: loc + 1, total: instance.locations.total + 1 })
            void updateBook(book.id, { percentage: pct })
          }).catch(() => { /* 生成失败时保留章节进度 */ })
        }, 1000)
      }
    })().catch(e => {
      if (!active) return
      setError(message(e))
      setLoading(false)
    })
    return () => {
      active = false
      clearTimeout(locationsTimer)
      try { view?.destroy() } catch { /* already destroyed */ }
      try { instance?.destroy() } catch { /* already destroyed */ }
    }
    // 切书或切换分页/滚动模式时重建；字号、行距、边距、主题由单独 effect 应用
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, flow])

  // 没有 nav/NCX 的 EPUB：首次打开目录时按各章 h1/title 生成一级目录，边读边显示并缓存
  async function buildFallbackToc() {
    const source = fallbackTocSource.current
    if (!source || fallbackTocBusy.current) return
    fallbackTocBusy.current = true
    const run = ++fallbackTocRun.current
    const { book: sourceBook, instance } = source
    const sections: any[] = instance.spine?.spineItems ?? []
    const items: TocItem[] = []
    setTocProgress({ done: 0, total: sections.length })
    for (let index = 0; index < sections.length; index += 1) {
      if (run !== fallbackTocRun.current) return
      const section = sections[index]
      try {
        await section.load(instance.load.bind(instance))
        const doc: Document | undefined = section.document
        const heading = doc?.querySelector('h1, h2, h3')
        const label = (heading?.textContent || doc?.title || '').replace(/\s+/g, ' ').trim()
        if (label) items.push({ label, href: section.href })
      } catch { /* 单章读取失败不影响其它章节 */ }
      // 读一章卸一章，两百多章的书也不会把整本 DOM 留在内存里
      section.unload()
      // 每 20 章刷新一次列表，不用等全部读完
      if (items.length && items.length % 20 === 0) setToc(items.slice())
      setTocProgress({ done: index + 1, total: sections.length })
    }
    if (run !== fallbackTocRun.current) return
    setToc(items)
    setTocProgress(null)
    fallbackTocBusy.current = false
    fallbackTocSource.current = null
    if (items.length) saveFallbackToc(sourceBook, items)
  }

  useEffect(() => {
    if (panel !== 'toc' || !ready) return
    void buildFallbackToc()
    // 是否生成由 fallbackTocSource/fallbackTocBusy 判断，不随其它状态重复触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel, ready])

  useEffect(() => {
    if (ready) rendition.current?.themes.fontSize(`${fontSize}%`)
  }, [fontSize, ready])

  useEffect(() => {
    if (ready && rendition.current) {
      applyTheme(rendition.current, theme, lineHeight, padding, flow)
      // 深色/浅色高亮叠加方式不同，主题变化后重放标记
      paintAnnotations(rendition.current, annotationsRef.current, theme)
    }
  }, [theme, lineHeight, padding, flow, ready])

  // 读取书籍正文实际使用的字体（如「Songti SC, serif」），让译文栏与原文一致
  useEffect(() => {
    if (!ready) return
    const timer = setTimeout(() => {
      const contents = rendition.current?.getContents?.() ?? []
      for (const item of contents) {
        const doc = item?.document as Document | undefined
        const body = doc?.body
        if (!doc || !body) continue
        const family = doc.defaultView?.getComputedStyle(body).fontFamily || ''
        if (family) setAiFontFamily(prev => prev === family ? prev : family)
        return
      }
    }, 80)
    return () => clearTimeout(timer)
  }, [ready, fontSize, lineHeight, theme, flow, aiMode])

  // 切 AI：只更新 spread 和容器尺寸，不重建整本书
  useEffect(() => {
    if (!ready) return
    const view = rendition.current
    if (!view) return
    const want: 'none' | 'auto' = aiMode ? 'none' : 'auto'
    if (appliedSpread.current !== want) {
      appliedSpread.current = want
      try { view.spread(want, 900) } catch { /* 未就绪 */ }
      resetSync()
    }
    if (aiMode) {
      const timer = setTimeout(() => aiRef.current.scheduleNow(0), 150)
      return () => clearTimeout(timer)
    }
  }, [aiMode, ready, resetSync])

  // 切换面板或沉浸模式时关闭标记弹层，避免锚点失效
  useEffect(() => {
    setPopover(null)
  }, [panel, immersive])

  useEffect(() => {
    if (!ready) return
    const el = viewer.current
    if (!el) return
    // 记录当前尺寸，跳过 ResizeObserver 的首次回调：
    // epub.js 的 resize() 会清空视图，滚动模式下此时尚未记录位置，清空后会一直空白
    let lastW = el.clientWidth
    let lastH = el.clientHeight
    let resizeTimer: ReturnType<typeof setTimeout> | undefined
    let recoverTimer: ReturnType<typeof setTimeout> | undefined
    const observer = new ResizeObserver(entries => {
      const rect = entries[0]?.contentRect
      const w = Math.round(rect?.width ?? el.clientWidth)
      const h = Math.round(rect?.height ?? el.clientHeight)
      if (w === lastW && h === lastH) return
      lastW = w
      lastH = h
      // 合并面板开合造成的连续尺寸变化，避免 resize 与 display 交错
      clearTimeout(resizeTimer)
      resizeTimer = setTimeout(() => {
        try { rendition.current?.resize() } catch { /* not ready */ }
        // 面板开合后再跳转可能让 epub.js 清空视图而不再重绘，这里兜底回到上次位置
        clearTimeout(recoverTimer)
        recoverTimer = setTimeout(() => {
          const view = rendition.current
          if (!view) return
          const contents = view.getContents?.() ?? []
          if (contents.length === 0) {
            const target = last.current?.cfi || book.cfi
            view.display(target || undefined).catch(() => {})
          }
        }, 200)
      }, 80)
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
      clearTimeout(resizeTimer)
      clearTimeout(recoverTimer)
    }
  }, [ready])

  // 外层快捷键：Esc 关闭面板，F 切换沉浸
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null
      if (target && /input|textarea|select/i.test(target.tagName)) return
      if (event.key === 'Escape') { setPanel(null); setPopover(null) }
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
    if (locationsReady.current) {
      try {
        const cfi = instance.locations.cfiFromPercentage(pct)
        if (cfi) {
          rendition.current?.display(cfi).catch(() => {})
          return
        }
      } catch { /* 退回章节跳转 */ }
    }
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

  function exportNotes() {
    if (annotations.length === 0 && bookmarks.length === 0) return
    const lines = [`# ${book.title} · 笔记`, '']
    if (book.author) lines.push(`作者：${book.author}`, '')
    lines.push(`导出时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`, '')

    if (annotations.length) {
      lines.push('## 标记', '')
      for (const item of [...annotations].sort((a, b) => a.createdAt - b.createdAt)) {
        lines.push(`> ${item.text.replace(/\n/g, '\n> ')}`, '')
        if (item.note) lines.push(`批注：${item.note}`, '')
        const meta = [COLOR_LABEL[item.color]]
        if (typeof item.percentage === 'number') meta.push(`进度：${percentText(item.percentage)}%`)
        meta.push(time(item.createdAt))
        lines.push(`- ${meta.join(' · ')}`, '')
      }
    }

    if (bookmarks.length) {
      lines.push('## 书签', '')
      for (const item of [...bookmarks].sort((a, b) => a.createdAt - b.createdAt)) {
        lines.push(`- 已读 ${percentText(item.percentage)}% · ${time(item.createdAt)}`)
      }
      lines.push('')
    }

    downloadText(lines.join('\n'), `${safeFilename(book.title)}-笔记.md`)
  }

  function saveAnnotations(next: Annotation[]) {
    setAnnotations(next)
    void updateBook(book.id, { annotations: next })
  }

  function clearIframeSelection() {
    try {
      rendition.current?.getContents?.().forEach((contents: any) => contents.window?.getSelection?.()?.removeAllRanges())
    } catch { /* 忽略 */ }
  }

  function createAnnotation(color: AnnotationColor, note: string) {
    const target = popoverRef.current
    if (!target) return
    const item: Annotation = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      cfi: target.cfi,
      text: target.text,
      color,
      note: note.trim() || undefined,
      percentage: last.current?.percentage ?? percentage,
      createdAt: Date.now(),
    }
    const next = [...annotations, item]
    saveAnnotations(next)
    paintAnnotations(rendition.current, next, theme)
    setPopover(null)
    clearIframeSelection()
  }

  function savePopover() {
    const target = popoverRef.current
    if (!target) return
    if (target.mode === 'new') {
      createAnnotation(target.color, target.note)
      return
    }
    if (!target.id) return
    const next = annotations.map(item => item.id === target.id
      ? { ...item, color: target.color, note: target.note.trim() || undefined }
      : item)
    saveAnnotations(next)
    paintAnnotations(rendition.current, next, theme)
    setPopover(null)
  }

  function removeAnnotation(id: string) {
    const target = annotations.find(item => item.id === id)
    const next = annotations.filter(item => item.id !== id)
    saveAnnotations(next)
    if (target) {
      try { rendition.current?.annotations?.remove(target.cfi, 'highlight') } catch { /* 忽略 */ }
    }
    setPopover(null)
  }

  /** 打开已有标记的编辑弹层；anchor 使用 .eb-view 坐标 */
  function showAnnotationEditor(item: Annotation, anchor?: { x: number; top: number; bottom: number }) {
    const vr = viewer.current?.getBoundingClientRect()
    const placement: 'above' | 'below' = anchor && anchor.top > 160 ? 'above' : 'below'
    const y = anchor ? (placement === 'above' ? anchor.top : anchor.bottom) : 60
    const x = anchor ? anchor.x : (vr ? vr.width / 2 : 160)
    setPopover({
      mode: 'edit', step: 'editor', id: item.id, cfi: item.cfi, text: item.text,
      color: item.color, note: item.note ?? '',
      x: Math.max(130, Math.min(Math.max(vr?.width ?? 260, 260) - 130, x)),
      y,
      placement,
    })
  }

  /** 从「标记」面板跳转：先关面板，等阅读区恢复宽度后再按正确页宽定位 */
  function jumpToAnnotation(item: Annotation) {
    const target = pointCfi(item.cfi)
    setPanel(null)
    window.setTimeout(() => {
      rendition.current?.display(target).catch(() => {})
    }, 220)
  }

  async function back() {
    if (last.current) await updateBook(book.id, { ...last.current, lastReadAt: Date.now() })
    onBack()
  }

  function toggleAi() {
    if (aiMode) {
      setAiMode(false)
      resetSync()
      return
    }
    if (flow === 'scrolled-doc') setFlow('paginated')
    setAiMode(true)
  }

  /** 用户显式选定模式：按书记住，之后不再被语言推断覆盖 */
  function changeAiProfile(next: AiProfile) {
    profilePickedRef.current = true
    setAiProfile(next)
    onMeta({ aiProfile: next })
    void updateBook(book.id, { aiProfile: next })
  }

  function acceptConsent() {
    const record: AiConsent = {
      noticeVersion: AI_NOTICE_VERSION,
      mode: runtime.mode,
      recipient: runtime.recipient,
      serviceId: runtime.serviceId || undefined,
      acceptedAt: Date.now(),
    }
    saveConsent(record)
    setConsent(record)
    ai.scheduleNow(0)
  }

  function saveAiSettings() {
    const next: LocalAiSettings = {
      baseUrl: normalizeBaseUrl(localAi.baseUrl),
      model: localAi.model.trim() || DEFAULT_MODEL,
      rememberKey: localAi.rememberKey,
    }
    saveLocalSettings(next)
    const existing = getKeyForBase(next.baseUrl)
    if (aiKeyInput.trim()) saveKeyForBase(next.baseUrl, aiKeyInput, next.rememberKey)
    else if (existing) saveKeyForBase(next.baseUrl, existing, next.rememberKey)
    setLocalAi(next)
    setAiKeyInput('')
    setKeyTick(v => v + 1)
    setAiSaved('已保存')
    window.setTimeout(() => setAiSaved(''), 2000)
  }

  function forgetAiKey() {
    forgetKeyForBase(localAi.baseUrl)
    setAiKeyInput('')
    setKeyTick(v => v + 1)
    setAiSaved('已忘记此服务的 Key')
    window.setTimeout(() => setAiSaved(''), 2000)
  }

  async function clearAiCache() {
    if (!window.confirm('清除当前浏览器里的全部 AI 译文缓存？')) return
    await clearAllTranslations()
    setCacheNote('AI 缓存已清除')
    window.setTimeout(() => setCacheNote(''), 2000)
  }

  const shown = pending ?? percentage
  const serverBlocked = !isLocalMode && serverAi !== null && !serverAi.enabled
  // 沉浸模式下整套阅读器界面跟随阅读主题；退出沉浸或离开阅读器后由组件样式自动恢复系统主题
  return <section className={`eb-reader${immersive ? ' is-immersive' : ''}`} data-eb-theme={theme}>
    <header className="eb-bar">
      <button type="button" className="ghost-button" onClick={() => void back()}>← 书架</button>
      <div className="eb-title"><strong>{book.title}</strong>{book.author && <span>{book.author}</span>}</div>
      <div className="eb-tools">
        <button type="button" className="eb-tool" aria-pressed={panel === 'toc'} onClick={() => setPanel(p => p === 'toc' ? null : 'toc')}>目录</button>
        <button type="button" className="eb-tool" aria-pressed={panel === 'bookmarks'} onClick={() => setPanel(p => p === 'bookmarks' ? null : 'bookmarks')}>书签</button>
        <button type="button" className="eb-tool" aria-pressed={panel === 'annotations'} onClick={() => setPanel(p => p === 'annotations' ? null : 'annotations')}>标记</button>
        <button type="button" className="eb-tool" aria-pressed={panel === 'settings'} onClick={() => setPanel(p => p === 'settings' ? null : 'settings')}>设置</button>
        <button type="button" className="eb-tool" aria-pressed={aiMode} onClick={toggleAi}
          disabled={!aiMode && serverBlocked}
          title={serverBlocked ? '服务端未配置 AI 阅读' : undefined}>AI 阅读</button>
        <button type="button" className="eb-tool" disabled={aiMode}
          title={aiMode ? 'AI 阅读仅支持翻页模式' : undefined}
          onClick={() => setFlow(v => v === 'paginated' ? 'scrolled-doc' : 'paginated')}>{flow === 'paginated' ? '滚动' : '翻页'}</button>
        <button type="button" className="eb-tool" aria-pressed={immersive} onClick={() => setImmersive(v => !v)}>{immersive ? '退出沉浸' : '沉浸'}</button>
      </div>
    </header>
    {error && <p className="it-error" role="alert">{error}</p>}
    <div className={`eb-body${aiMode ? ' is-ai' : ''}${aiMode && isNarrow ? ' is-narrow' : ''}`} ref={body}>
      {panel === 'toc' && <aside className="eb-toc">
        <div className="eb-toc-head"><strong>目录</strong><button type="button" className="link-button" onClick={() => setPanel(null)}>关闭</button></div>
        {toc.length ? <Toc items={toc} current={currentHref} onPick={goto} />
          : tocProgress
            ? <p className="eb-muted">正在按章节标题生成目录… {tocProgress.done}/{tocProgress.total}</p>
            : <p className="eb-muted">这本书没有目录。</p>}
      </aside>}
      {panel === 'bookmarks' && <aside className="eb-toc">
        <div className="eb-toc-head"><strong>书签</strong><span className="eb-toc-actions">
          <button type="button" className="link-button" disabled={!annotations.length && !bookmarks.length} onClick={exportNotes}>导出笔记</button>
          <button type="button" className="link-button" disabled={!ready} onClick={addBookmark}>添加当前页</button>
        </span></div>
        {bookmarks.length ? <ul className="eb-toc-list">
          {[...bookmarks].sort((a, b) => b.createdAt - a.createdAt).map(item => <li key={item.id} className="eb-bookmark">
            <button type="button" onClick={() => { rendition.current?.display(item.cfi).catch(() => {}); setPanel(null) }}>
              已读 {percentText(item.percentage)}% · {time(item.createdAt)}
            </button>
            <button type="button" className="eb-bm-del" aria-label="删除书签" onClick={() => removeBookmark(item.id)}>×</button>
          </li>)}
        </ul> : <p className="eb-muted">还没有书签，点「添加当前页」记录当前位置。</p>}
      </aside>}
      {panel === 'annotations' && <aside className="eb-toc">
        <div className="eb-toc-head"><strong>标记</strong><span className="eb-toc-actions">
          <button type="button" className="link-button" disabled={!annotations.length && !bookmarks.length} onClick={exportNotes}>导出笔记</button>
          <button type="button" className="link-button" onClick={() => setPanel(null)}>关闭</button>
        </span></div>
        {annotations.length ? <ul className="eb-toc-list">
          {[...annotations].sort((a, b) => b.createdAt - a.createdAt).map(item => <li key={item.id} className="eb-annotation">
            <button type="button" className="eb-ann-item" onClick={() => jumpToAnnotation(item)}>
              <i className={`eb-ann-dot is-${item.color}`} />
              <span className="eb-ann-text">{item.text}</span>
              {item.note && <span className="eb-ann-note">{item.note}</span>}
              <span className="eb-ann-time">{time(item.createdAt)}</span>
            </button>
            <button type="button" className="eb-bm-del" aria-label="删除标记" onClick={() => removeAnnotation(item.id)}>×</button>
          </li>)}
        </ul> : <p className="eb-muted">选中正文文字即可添加标记或批注。</p>}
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
          <div className="eb-setting">
            <span>AI 阅读模式</span>
            <div className="eb-choices">
              <button type="button" className="eb-tool" aria-pressed={aiProfile === 'wenyan'} onClick={() => changeAiProfile('wenyan')}>文言助读</button>
              <button type="button" className="eb-tool" aria-pressed={aiProfile === 'translate'} onClick={() => changeAiProfile('translate')}>外语翻译</button>
            </div>
            <p className="eb-hint">{aiProfile === 'wenyan'
              ? '把文言原文译成现代白话，难处给短注，适合古籍与文言选读。'
              : '把外语原文译成简体中文，左右对照，适合英文等外文书。'}</p>
          </div>
          {isLocalMode ? <div className="eb-setting eb-ai-setting">
            <span>AI 阅读</span>
            <p className="eb-hint">Key 只保存在当前浏览器。开启后会提前翻译后面最多 5 页，可能消耗模型额度。</p>
            <label className="eb-ai-field">API Key
              <input type="password" autoComplete="off" value={aiKeyInput}
                placeholder={hasKeyForBase(localAi.baseUrl) ? '已保存（不回显）' : '填写当前服务的 Key'}
                onChange={e => setAiKeyInput(e.target.value)} />
            </label>
            <label className="eb-ai-field">模型
              <input type="text" value={localAi.model} onChange={e => setLocalAi(v => ({ ...v, model: e.target.value }))} />
            </label>
            <details className="eb-ai-advanced">
              <summary>高级</summary>
              <label className="eb-ai-field">服务地址
                <input type="text" value={localAi.baseUrl}
                  onChange={e => {
                    setLocalAi(v => ({ ...v, baseUrl: e.target.value }))
                    // 换服务地址时清空待保存的 Key，避免把旧地址的 Key 带到新地址
                    setAiKeyInput('')
                  }} />
              </label>
            </details>
            <label className="eb-ai-check">
              <input type="checkbox" checked={localAi.rememberKey}
                onChange={e => setLocalAi(v => ({ ...v, rememberKey: e.target.checked }))} />
              记住此服务的 Key
            </label>
            <div className="eb-choices">
              <button type="button" className="primary-button" onClick={saveAiSettings}>保存</button>
              <button type="button" className="ghost-button" disabled={!hasKeyForBase(localAi.baseUrl)} onClick={forgetAiKey}>忘记此服务的 Key</button>
            </div>
            {aiSaved && <p className="eb-hint">{aiSaved}</p>}
            <p className="eb-hint">开启后每次发送书名、一页原文和前后各最多 400 字，不上传 EPUB 文件、笔记或书签。</p>
          </div> : <div className="eb-setting">
            <span>AI 阅读</span>
            <p className="eb-hint">由服务端配置{serverAi?.model ? ` · ${serverAi.model}` : ''}{serverAi?.recipientHost ? ` · 接收方 ${serverAi.recipientHost}` : ''}</p>
            {serverAiError && <p className="eb-error">{serverAiError}</p>}
          </div>}
          <div className="eb-setting">
            <span>AI 缓存</span>
            <button type="button" className="ghost-button" onClick={() => void clearAiCache()}>清除全部 AI 缓存</button>
            {cacheNote && <p className="eb-hint">{cacheNote}</p>}
          </div>
        </div>
      </aside>}
      <div className="eb-pane" ref={pane}>
        <div className="eb-view" ref={viewer} style={{ background: THEME_BG[theme] }}>
          {loading && <div className="eb-loading">正在打开电子书…</div>}
          {popover && <div className={`eb-ann-pop${popover.step === 'editor' ? ' is-editor' : ''}${popover.placement === 'below' ? ' is-below' : ''}`}
            style={{ left: popover.x, top: popover.y }}
            onPointerDown={() => { holdRef.current = Date.now() }}>
            <div className="eb-ann-colors">
              {ANNO_TYPES.map(c => <button key={c} type="button" className={`eb-ann-color${popover.color === c ? ' is-active' : ''}`}
                style={{ background: ANNO_COLORS[c].hex }} aria-label={ANNO_COLORS[c].name} title={ANNO_COLORS[c].name}
                onClick={() => {
                  if (popover.step === 'actions') createAnnotation(c, '')
                  else setPopover(p => p ? { ...p, color: c } : p)
                }} />)}
            </div>
            {popover.step === 'editor' ? <>
              {popover.mode === 'edit' && <p className="eb-ann-quote">{popover.text}</p>}
              <textarea className="eb-ann-textarea" rows={3} placeholder="写下你的批注…" value={popover.note}
                onChange={e => setPopover(p => p ? { ...p, note: e.target.value } : p)} autoFocus />
              <div className="eb-ann-actions">
                {popover.mode === 'edit' && <button type="button" className="link-button eb-ann-danger" onClick={() => popover.id && removeAnnotation(popover.id)}>删除</button>}
                <span className="eb-ann-spacer" />
                <button type="button" className="link-button" onClick={() => setPopover(null)}>取消</button>
                <button type="button" className="primary-button" onClick={savePopover}>保存</button>
              </div>
            </> : <button type="button" className="eb-ann-write" onClick={() => setPopover(p => p ? { ...p, step: 'editor' } : p)}>写批注</button>}
          </div>}
        </div>
      </div>
      {aiMode && <AiColumn
        state={ai.state}
        bodyRef={aiBody}
        profile={aiProfile}
        page={chapterPage.page}
        total={chapterPage.total}
        percentage={percentage}
        bookPage={bookPage.page}
        bookTotal={bookPage.total}
        fontSize={fontSize}
        lineHeight={lineHeight}
        textFontFamily={aiProfile === 'wenyan' ? aiFontFamily : ''}
        recipient={runtime.recipient}
        model={runtime.model}
        mode={runtime.mode}
        onConsent={acceptConsent}
        onDecline={() => setAiMode(false)}
        onOpenSettings={() => setPanel('settings')}
        onRetry={ai.regenerate}
        onRegenerate={ai.regenerate}
      />}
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
      <span className="eb-percent">{percentText(shown)}%</span>
      <span className="eb-page" title="全书页码按文字位置划分，字体变化不影响总数">
        {bookPage.total > 0 ? `全书 ${bookPage.page}/${bookPage.total} 页` : '全书页计算中…'}
      </span>
      <button type="button" className="ghost-button" disabled={!ready} onClick={() => rendition.current?.next()}>下一页</button>
    </footer>
  </section>
}
