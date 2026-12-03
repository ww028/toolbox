import { useCallback, useEffect, useRef, useState } from 'react'
import type { Book } from '../library'
import { AiRequestError, streamReading } from './client'
import { getUnits, putUnit, translationKey } from './cache'
import { extractPage, type PageLocation, type PagePayload, type PageUnit } from './extract'
import { parseUnitOutput, type AiProfile, type ParsedReading } from './prompt'
import { PageWindow, type LayoutStyle, type Viewport, type WindowPage } from './pageWindow'
import type { Theme } from '../theme'

export type AiStatus =
  | 'off'
  | 'loading-config'
  | 'unconfigured'
  | 'consent'
  | 'waiting'
  | 'streaming'
  | 'done'
  | 'error'
  | 'empty'
  | 'unsupported'

export interface AiUnitView {
  key: string
  translation: string
  note: string
  status: 'waiting' | 'streaming' | 'done' | 'error'
  startsBeforePage: boolean
  endsAfterPage: boolean
}

export interface AiViewState {
  status: AiStatus
  units: AiUnitView[]
  fallbackTranslation: string
  fallbackNote: string
  error: string
  notice: string
  cached: boolean
  truncated: boolean
  incomplete: boolean
  model: string
  requestId: string
}

export interface AiRuntime {
  mode: 'local' | 'server'
  profile: AiProfile
  ready: boolean
  enabled: boolean
  reason: string
  recipient: string
  serviceId: string
  model: string
  promptVersion: string
  baseUrl?: string
  apiKey?: string
}

interface UnitResult {
  key: string
  unit: PageUnit
  translation: string
  note: string
  status: 'streaming' | 'done' | 'error'
  finishReason: string
  done: boolean
  cached: boolean
  requestId: string
  incomplete: boolean
  error: string
}

interface PageUnitState extends PageUnit { key: string }

interface PrefetchedPage {
  payload: PagePayload
  units: PageUnitState[]
  pageKey: string
}

interface PageTask {
  pageKey: string
  payload: PagePayload
  allUnits: PageUnitState[]
  requestUnits: PageUnitState[]
  controller: AbortController
  priority: 'current' | 'prefetch'
  raw: string
  fallback?: ParsedReading
  flushTimer?: ReturnType<typeof setTimeout>
  aborted: boolean
}

interface QueueItem {
  startCfi: string
  pageKey: string
  payload: PagePayload
  units: PageUnitState[]
  missing: PageUnitState[]
}

interface Options {
  book: Book
  enabled: boolean
  ready: boolean
  epub: any
  rendition: any
  viewerEl: HTMLElement | null
  fontSize: number
  lineHeight: number
  padding: number
  theme: Theme
  isNarrow: boolean
  runtime: AiRuntime
  consentOk: boolean
  onPageChange?: () => void
}

const EMPTY: AiViewState = {
  status: 'off',
  units: [],
  fallbackTranslation: '',
  fallbackNote: '',
  error: '',
  notice: '',
  cached: false,
  truncated: false,
  incomplete: false,
  model: '',
  requestId: '',
}

const PREFETCH_PAGES = 5
const PAGE_DEBOUNCE_MS = 300
const MAX_UNIT_RESULTS = 400
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const tailText = (value: string, limit: number) => Array.from(value).slice(-limit).join('')

function errorText(error: AiRequestError, mode: 'local' | 'server'): string {
  switch (error.code) {
    case 'unauthorized':
      return mode === 'local' ? 'API Key 无效或已过期' : '请先登录后再使用 AI 阅读'
    case 'auth_disabled':
      return '登录能力未启用，AI 阅读不可用'
    case 'ai_disabled':
      return error.message || 'AI 阅读未配置'
    case 'upstream_auth':
      return 'AI 服务认证失败，请检查服务端配置'
    case 'rate_limited':
      return error.retryAfter
        ? `请求过于频繁，请约 ${Math.ceil(error.retryAfter)} 秒后重试`
        : '请求过于频繁，请稍后重试'
    case 'payload_too_large':
      return '本页内容超过上限，暂时无法翻译'
    case 'timeout':
      return '翻译超时，请重试'
    case 'network':
      return error.message || '无法连接翻译服务，请检查网络'
    default:
      return error.message || 'AI 服务暂时不可用'
  }
}

function makePageKey(units: PageUnitState[]): string {
  return `page|${units.map(unit => unit.key).join('|')}`
}

/**
 * 句/段级单元的翻译调度：
 * - 页面由若干完整段落/句组组成；当前页优先，缺失单元合并成一次请求
 * - 预译后五页；每页只请求未缓存的单元
 * - 单元缓存跨页复用，翻到下一页时不重复请求交界句
 */
export function useAiReading(options: Options) {
  const [state, setState] = useState<AiViewState>(EMPTY)
  const optsRef = useRef(options)
  optsRef.current = options

  const mountedRef = useRef(true)
  const lastLocRef = useRef<PageLocation | null>(null)
  const currentStartRef = useRef('')
  const currentPageKeyRef = useRef('')
  const currentUnitsRef = useRef<PageUnitState[]>([])
  const currentPayloadRef = useRef<PagePayload | null>(null)
  const epochRef = useRef(0)
  const runTokenRef = useRef(0)
  const windowTokenRef = useRef(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const cooldownTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const activeRef = useRef<PageTask | null>(null)
  const queueRef = useRef<QueueItem[]>([])
  const unitResultsRef = useRef<Map<string, UnitResult>>(new Map())
  const unitOrderRef = useRef<string[]>([])
  const prefetchedRef = useRef<Map<string, PrefetchedPage>>(new Map())
  const windowEntriesRef = useRef<WindowPage[]>([])
  /** 预译窗口是为哪一页规划的；窗口条目只含未来页，不含当前页 */
  const windowBaseRef = useRef('')
  const pageWindowRef = useRef<{ book: any; window: PageWindow } | null>(null)
  const cooldownUntilRef = useRef(0)
  const prefetchPausedRef = useRef(false)
  const restoreRef = useRef<Map<string, UnitResult> | null>(null)
  const runRef = useRef<(force: boolean) => Promise<void>>(async () => {})
  const planRef = useRef<() => Promise<void>>(async () => {})
  const pumpRef = useRef<() => void>(() => {})

  const update = useCallback((next: Partial<AiViewState> | ((prev: AiViewState) => AiViewState)) => {
    if (!mountedRef.current) return
    setState(prev => typeof next === 'function' ? next(prev) : { ...prev, ...next })
  }, [])

  const resetState = useCallback((next: Partial<AiViewState>) => {
    if (!mountedRef.current) return
    setState({ ...EMPTY, ...next })
  }, [])

  function runtimeDeps(runtime: AiRuntime) {
    return `${runtime.mode}|${runtime.profile}|${runtime.ready}|${runtime.enabled}|${runtime.serviceId}|${runtime.model}|${runtime.promptVersion}|${runtime.baseUrl ?? ''}|${runtime.apiKey ? 'key' : ''}|${runtime.recipient}`
  }

  async function unitKey(unit: PageUnit, boundary?: string): Promise<string> {
    const o = optsRef.current
    const parts = [
      String(o.book.id),
      unit.chapterHref,
      unit.index,
      unit.text,
      o.runtime.profile,
      o.runtime.serviceId,
      o.runtime.model,
      o.runtime.promptVersion,
    ]
    // 每页最后一个单元可能包含页内分界标记，按页起始 CFI 单独缓存，避免下一页复用错位置
    if (boundary) parts.push(`boundary:${boundary}`)
    const hash = await translationKey(parts)
    return hash ?? `mem|${parts.join('\u0001')}`
  }

  async function prepareUnits(payload: PagePayload): Promise<PageUnitState[]> {
    const last = payload.units.length - 1
    return Promise.all(payload.units.map(async (unit, index) => ({
      ...unit,
      key: await unitKey(unit, index === last ? payload.startCfi : undefined),
    })))
  }

  function rememberUnit(result: UnitResult) {
    unitResultsRef.current.set(result.key, result)
    const order = unitOrderRef.current
    const at = order.indexOf(result.key)
    if (at >= 0) order.splice(at, 1)
    order.push(result.key)
    while (order.length > MAX_UNIT_RESULTS) {
      const oldest = order.shift()
      if (!oldest) break
      if (!currentUnitsRef.current.some(unit => unit.key === oldest)) unitResultsRef.current.delete(oldest)
    }
  }

  function touchesCurrent(units: PageUnitState[]): boolean {
    if (!units.length) return false
    return units.some(unit => currentUnitsRef.current.some(current => current.key === unit.key))
  }

  function currentDone(): boolean {
    const units = currentUnitsRef.current
    if (!units.length) return false
    return units.every(unit => unitResultsRef.current.get(unit.key)?.status === 'done')
  }

  function inFlightKeys(): Set<string> {
    const keys = new Set<string>()
    activeRef.current?.requestUnits.forEach(unit => keys.add(unit.key))
    queueRef.current.forEach(item => item.missing.forEach(unit => keys.add(unit.key)))
    return keys
  }

  /**
   * 当前页之后的第一页。预译窗口只保存未来页，因此必须校验窗口确实是从当前页规划的，
   * 否则跳读后旧窗口的条目会被误当成下一页。
   */
  function nextPageEntry(): WindowPage | undefined {
    const current = currentPayloadRef.current?.startCfi ?? ''
    if (!current || windowBaseRef.current !== current) return undefined
    return windowEntriesRef.current.find(page => page.payload) ?? undefined
  }

  function composeCurrent(notice = '') {
    const units = currentUnitsRef.current
    if (!units.length) return
    const payload = currentPayloadRef.current
    const nextPage = nextPageEntry()
    const nextPrepared = nextPage ? prefetchedRef.current.get(nextPage.startCfi)?.units ?? [] : []
    const identity = (unit: PageUnitState) => `${unit.index}|${unit.text}`
    const nextIdentities = new Set(nextPrepared.map(identity))

    const views: AiUnitView[] = units.map(unit => {
      const result = unitResultsRef.current.get(unit.key)
      return {
        key: unit.key,
        translation: result?.translation ?? '',
        note: result?.note ?? '',
        status: result ? (result.status === 'done' ? 'done' : result.status === 'error' ? 'error' : 'streaming') : 'waiting',
        startsBeforePage: unit.startsBeforePage,
        // 下一页的单元里出现同一个段落，说明本段跨页；即使 CFI 偏移不准也能标出「接下页」
        endsAfterPage: unit.endsAfterPage || nextIdentities.has(identity(unit)),
      }
    })

    const results = units.map(unit => unitResultsRef.current.get(unit.key))
    const allDone = results.every(result => result?.status === 'done')
    const anyError = results.some(result => result?.status === 'error')
    const anyContent = results.some(result => result?.translation || result?.note)
    const streaming = results.some(result => result?.status === 'streaming')
    const status: AiStatus = allDone
      ? 'done'
      : anyError ? 'error' : anyContent || streaming ? 'streaming' : 'waiting'
    const fallback = activeRef.current?.fallback
    update({
      status,
      units: views,
      fallbackTranslation: !anyContent && fallback ? fallback.translation : '',
      fallbackNote: !anyContent && fallback ? fallback.note : '',
      error: anyError ? (results.find(result => result?.status === 'error')?.error || '本页部分内容翻译失败') : '',
      notice,
      cached: allDone && results.every(result => result?.cached),
      truncated: payload?.truncated ?? false,
      incomplete: results.some(result => result?.incomplete),
      model: optsRef.current.runtime.model,
      requestId: results.find(result => result?.requestId)?.requestId ?? '',
    })
  }

  function scheduleFlush(task: PageTask) {
    if (task.flushTimer) return
    if (task.priority !== 'current' && !touchesCurrent(task.requestUnits)) return
    task.flushTimer = setTimeout(() => {
      task.flushTimer = undefined
      composeCurrent()
    }, 50)
  }

  function saveUnit(result: UnitResult) {
    const o = optsRef.current
    void putUnit({
      key: result.key,
      bookId: o.book.id,
      chapterHref: result.unit.chapterHref,
      unitIndex: result.unit.index,
      unitText: result.unit.text,
      translation: result.translation,
      note: result.note,
      finishReason: result.finishReason,
      model: o.runtime.model,
      profile: o.runtime.profile,
      promptVersion: o.runtime.promptVersion,
      createdAt: Date.now(),
    })
  }

  async function resolveUnits(units: PageUnitState[], force: boolean): Promise<PageUnitState[]> {
    if (force) {
      const restore = new Map<string, UnitResult>()
      for (const unit of units) {
        const old = unitResultsRef.current.get(unit.key)
        if (old) restore.set(unit.key, old)
        unitResultsRef.current.delete(unit.key)
      }
      restoreRef.current = restore
      return units
    }

    const inFlight = inFlightKeys()
    const toLoad: PageUnitState[] = []
    for (const unit of units) {
      const known = unitResultsRef.current.get(unit.key)
      if (known?.status === 'done' || known?.status === 'streaming') continue
      if (inFlight.has(unit.key)) continue
      toLoad.push(unit)
    }
    if (toLoad.length) {
      const cached = await getUnits(toLoad.map(unit => unit.key))
      for (const unit of toLoad) {
        const record = cached.get(unit.key)
        if (record && record.translation && record.finishReason === 'stop') {
          rememberUnit({
            key: unit.key,
            unit,
            translation: record.translation,
            note: record.note,
            status: 'done',
            finishReason: record.finishReason,
            done: true,
            cached: true,
            requestId: '',
            incomplete: false,
            error: '',
          })
        }
      }
    }

    const missing: PageUnitState[] = []
    for (const unit of units) {
      const known = unitResultsRef.current.get(unit.key)
      if (!known) missing.push(unit)
      else if (known.status === 'error' && !inFlight.has(unit.key)) missing.push(unit)
    }
    return missing
  }

  function abortActive() {
    const task = activeRef.current
    if (!task) return
    task.aborted = true
    clearTimeout(task.flushTimer)
    try { task.controller.abort() } catch { /* 已结束 */ }
    activeRef.current = null
    task.requestUnits.forEach(unit => {
      const result = unitResultsRef.current.get(unit.key)
      if (result?.status === 'streaming') unitResultsRef.current.delete(unit.key)
    })
  }

  function clearQueue() {
    queueRef.current = []
  }

  function stopAll() {
    clearTimeout(timerRef.current)
    abortActive()
    clearQueue()
    runTokenRef.current += 1
    windowTokenRef.current += 1
  }

  function startCooldown(seconds: number) {
    const wait = Math.max(1, Math.ceil(seconds))
    cooldownUntilRef.current = Date.now() + wait * 1000
    prefetchPausedRef.current = true
    clearTimeout(cooldownTimerRef.current)
    cooldownTimerRef.current = setTimeout(() => {
      prefetchPausedRef.current = false
      pumpRef.current()
    }, wait * 1000 + 60)
  }

  function promote(task: PageTask) {
    task.priority = 'current'
    currentPageKeyRef.current = task.pageKey
    composeCurrent()
  }

  function startPageTask(
    payload: PagePayload,
    allUnits: PageUnitState[],
    requestUnits: PageUnitState[],
    pageKey: string,
    priority: 'current' | 'prefetch',
  ) {
    const o = optsRef.current
    const task: PageTask = {
      pageKey,
      payload,
      allUnits,
      requestUnits,
      controller: new AbortController(),
      priority,
      raw: '',
      aborted: false,
    }
    activeRef.current = task
    const lastUnit = allUnits[allUnits.length - 1]
    const includesLast = Boolean(lastUnit && requestUnits.some(unit => unit.key === lastUnit.key))
    const pageEnd = includesLast && !payload.atEnd ? tailText(payload.text, 80) : ''
    requestUnits.forEach(unit => {
      const known = unitResultsRef.current.get(unit.key)
      if (known?.status === 'done') return
      rememberUnit({
        key: unit.key,
        unit,
        translation: '',
        note: '',
        status: 'streaming',
        finishReason: '',
        done: false,
        cached: false,
        requestId: '',
        incomplete: false,
        error: '',
      })
    })
    if (priority === 'current') composeCurrent()

    void (async () => {
      try {
        const result = await streamReading({
          mode: o.runtime.mode,
          profile: o.runtime.profile,
          baseUrl: o.runtime.baseUrl,
          apiKey: o.runtime.apiKey,
          model: o.runtime.model,
          input: {
            profile: o.runtime.profile,
            bookTitle: payload.bookTitle,
            before: payload.before,
            after: payload.after,
            pageEnd,
            units: requestUnits.map((unit, index) => ({ index: index + 1, text: unit.text })),
          },
          signal: task.controller.signal,
          onDelta: chunk => {
            task.raw += chunk
            const parsed = parseUnitOutput(task.raw, requestUnits.length, true)
            if (parsed.fallback) task.fallback = parsed.fallback
            for (const parsedUnit of parsed.units) {
              const unit = requestUnits[parsedUnit.index - 1]
              if (!unit) continue
              const known = unitResultsRef.current.get(unit.key)
              if (known) {
                known.translation = parsedUnit.translation
                known.note = parsedUnit.note
                known.status = 'streaming'
              } else {
                rememberUnit({
                  key: unit.key,
                  unit,
                  translation: parsedUnit.translation,
                  note: parsedUnit.note,
                  status: 'streaming',
                  finishReason: '',
                  done: false,
                  cached: false,
                  requestId: '',
                  incomplete: false,
                  error: '',
                })
              }
            }
            scheduleFlush(task)
          },
        })
        if (task.aborted) return

        const parsed = parseUnitOutput(result.raw, requestUnits.length, false)
        if (parsed.fallback) task.fallback = parsed.fallback
        const completeBatch = result.done && result.finishReason === 'stop' && !parsed.fallback

        requestUnits.forEach((unit, index) => {
          const parsedUnit = parsed.units.find(item => item.index === index + 1)
          if (parsedUnit && (parsedUnit.translation || parsedUnit.note)) {
            const final: UnitResult = {
              key: unit.key,
              unit,
              translation: parsedUnit.translation,
              note: parsedUnit.note,
              status: 'done',
              finishReason: result.finishReason,
              done: result.done,
              cached: false,
              requestId: result.requestId ?? '',
              incomplete: !completeBatch,
              error: '',
            }
            rememberUnit(final)
            if (completeBatch) saveUnit(final)
          } else {
            const known = unitResultsRef.current.get(unit.key)
            if (known) {
              known.status = 'error'
              known.incomplete = true
              known.error = parsed.fallback ? '模型未按单元返回' : '模型没有返回这个单元'
            }
          }
        })

        if (touchesCurrent(requestUnits) || task.priority === 'current') {
          composeCurrent(parsed.fallback ? '模型未按单元返回，已整段显示；可重试' : '')
        }
        if (currentDone()) {
          if (task.priority === 'current') {
            prefetchPausedRef.current = false
            if (restoreRef.current) restoreRef.current = null
          }
          void planRef.current()
        }
      } catch (error) {
        if (task.aborted) return
        const aiError = error instanceof AiRequestError ? error : new AiRequestError('upstream', 'AI 服务暂时不可用')
        if (aiError.code === 'aborted') return
        if (aiError.code === 'rate_limited') startCooldown(aiError.retryAfter ?? 30)
        if (['unauthorized', 'auth_disabled', 'ai_disabled', 'upstream_auth', 'network', 'upstream'].includes(aiError.code)) {
          prefetchPausedRef.current = true
        }
        const message = errorText(aiError, o.runtime.mode)
        requestUnits.forEach(unit => {
          const known = unitResultsRef.current.get(unit.key)
          if (known) {
            known.status = 'error'
            known.incomplete = true
            known.error = message
          } else {
            rememberUnit({
              key: unit.key,
              unit,
              translation: '',
              note: '',
              status: 'error',
              finishReason: 'error',
              done: false,
              cached: false,
              requestId: aiError.requestId ?? '',
              incomplete: true,
              error: message,
            })
          }
        })
        if (touchesCurrent(requestUnits) || task.priority === 'current') {
          if (!requestUnits.some(unit => unitResultsRef.current.get(unit.key)?.translation) && restoreRef.current) {
            restoreRef.current.forEach((old, key) => unitResultsRef.current.set(key, old))
            restoreRef.current = null
            composeCurrent('重新生成失败，已保留原译文')
          } else {
            composeCurrent()
          }
        }
      } finally {
        if (activeRef.current === task) activeRef.current = null
        pumpRef.current()
      }
    })()
  }

  function pump() {
    const o = optsRef.current
    if (!o.enabled || !o.runtime.enabled || !o.consentOk) return
    if (prefetchPausedRef.current || Date.now() < cooldownUntilRef.current) return
    if (activeRef.current) return
    if (!currentDone()) return
    while (queueRef.current.length) {
      const item = queueRef.current.shift()
      if (!item) break
      const missing = item.missing.filter(unit => {
        const known = unitResultsRef.current.get(unit.key)
        return !known || (known.status !== 'done' && known.status !== 'error')
      })
      if (!missing.length) continue
      startPageTask(item.payload, item.units, missing, item.pageKey, 'prefetch')
      return
    }
  }
  pumpRef.current = pump

  async function runCurrent(force: boolean) {
    const o = optsRef.current
    if (!o.enabled) return
    if (!o.ready) { resetState({ status: 'waiting' }); return }
    if (!o.runtime.ready) { resetState({ status: 'loading-config' }); return }
    if (!o.runtime.enabled) { resetState({ status: 'unconfigured', error: o.runtime.reason }); return }
    if (!o.consentOk) { resetState({ status: 'consent' }); return }
    const loc = lastLocRef.current
    const rendition = o.rendition
    if (!loc || !rendition) {
      resetState({ status: 'waiting' })
      return
    }
    const epoch = epochRef.current
    const token = ++runTokenRef.current
    const now = Date.now()
    if (now < cooldownUntilRef.current) {
      const wait = Math.ceil((cooldownUntilRef.current - now) / 1000)
      resetState({ status: 'error', error: `请求过于频繁，请约 ${wait} 秒后重试` })
      return
    }

    let extracted = await extractPage(o.book, rendition, loc, o.book.title, { currentIndex: loc.start.index })
    if (token !== runTokenRef.current || epoch !== epochRef.current || !o.enabled) return
    if (!extracted.ok && extracted.reason === 'unlocated') {
      await delay(250)
      if (token !== runTokenRef.current) return
      extracted = await extractPage(o.book, rendition, loc, o.book.title, { currentIndex: loc.start.index })
    }
    if (!extracted.ok) {
      if (extracted.reason === 'unsupported') {
        prefetchPausedRef.current = true
        resetState({ status: 'unsupported' })
      } else if (extracted.reason === 'empty') {
        resetState({ status: 'empty' })
      } else {
        resetState({ status: 'error', error: '未能定位本页文字' })
      }
      return
    }

    const payload = extracted.payload
    currentPayloadRef.current = payload
    const units = await prepareUnits(payload)
    if (token !== runTokenRef.current || epoch !== epochRef.current) return
    currentUnitsRef.current = units
    const pageKey = makePageKey(units)
    currentPageKeyRef.current = pageKey
    prefetchedRef.current.set(payload.startCfi, { payload, units, pageKey })

    const missing = await resolveUnits(units, force)
    if (token !== runTokenRef.current || epoch !== epochRef.current) return

    if (!force && !missing.length) {
      composeCurrent()
      if (currentDone()) void planRef.current()
      return
    }
    if (!force && activeRef.current?.pageKey === pageKey) {
      promote(activeRef.current)
      composeCurrent()
      return
    }
    if (!force) restoreRef.current = null

    if (activeRef.current) abortActive()
    clearQueue()
    startPageTask(payload, units, force ? units : missing.length ? missing : units, pageKey, 'current')
  }
  runRef.current = runCurrent

  async function planWindow() {
    const o = optsRef.current
    if (!o.enabled || !o.runtime.enabled || !o.consentOk) return
    if (prefetchPausedRef.current || Date.now() < cooldownUntilRef.current) return
    const loc = lastLocRef.current
    const viewer = o.viewerEl
    if (!loc || !viewer) return
    const viewport: Viewport = { width: viewer.clientWidth, height: viewer.clientHeight }
    if (viewport.width < 80 || viewport.height < 80) return

    const epoch = epochRef.current
    const token = ++windowTokenRef.current
    const baseStart = loc.start.cfi
    const style: LayoutStyle = {
      fontSize: o.fontSize,
      lineHeight: o.lineHeight,
      padding: o.padding,
      theme: o.theme,
    }
    if (!pageWindowRef.current || pageWindowRef.current.book !== o.epub) {
      pageWindowRef.current?.window.destroy()
      pageWindowRef.current = { book: o.epub, window: new PageWindow(o.epub) }
    }
    const pageWindow = pageWindowRef.current.window

    const existing = windowEntriesRef.current
    const at = existing.findIndex(page => page.startCfi === loc.start.cfi)
    let pages: WindowPage[] | null = null

    if (at >= 0) {
      const keep = existing.slice(at + 1)
      const need = PREFETCH_PAGES - keep.length
      if (need <= 0) {
        pages = keep.slice(0, PREFETCH_PAGES)
      } else {
        const last = keep[keep.length - 1]
        const added = await pageWindow.advance(
          last ? last.startCfi : loc.start.cfi,
          need,
          viewport,
          style,
          { bookTitle: o.book.title, verifyText: last?.payload?.text },
        )
        if (token !== windowTokenRef.current || epoch !== epochRef.current) return
        if (lastLocRef.current?.start.cfi !== baseStart) return
        if (added === null) { console.warn('[ebook-ai] 本次预译跳过：离屏边界未对齐'); return }
        pages = [...keep, ...added].slice(0, PREFETCH_PAGES)
      }
    } else {
      const added = await pageWindow.advance(
        loc.start.cfi,
        PREFETCH_PAGES,
        viewport,
        style,
        { bookTitle: o.book.title, verifyText: currentPayloadRef.current?.text },
      )
      if (token !== windowTokenRef.current || epoch !== epochRef.current) return
      if (lastLocRef.current?.start.cfi !== baseStart) return
      if (added === null) { console.warn('[ebook-ai] 本次预译跳过：离屏边界未对齐'); return }
      pages = added
    }

    windowEntriesRef.current = pages
    windowBaseRef.current = baseStart
    if (!pages.length && !loc.atEnd) console.warn('[ebook-ai] 未规划到未来页', { start: loc.start.cfi, epoch })
    const starts = new Set(pages.map(page => page.startCfi))
    queueRef.current = queueRef.current.filter(item => starts.has(item.startCfi))
    const active = activeRef.current
    if (active && active.priority === 'prefetch' && !starts.has(active.payload.startCfi)) abortActive()

    for (const page of pages) {
      if (!page.payload) continue
      const units = await prepareUnits(page.payload)
      if (token !== windowTokenRef.current) return
      const pageKey = makePageKey(units)
      prefetchedRef.current.set(page.startCfi, { payload: page.payload, units, pageKey })
      const missing = await resolveUnits(units, false)
      if (token !== windowTokenRef.current) return
      if (!missing.length) continue
      if (queueRef.current.some(item => item.pageKey === pageKey)) continue
      queueRef.current.push({
        startCfi: page.startCfi,
        pageKey,
        payload: page.payload,
        units,
        missing,
      })
    }
    pumpRef.current()
    composeCurrent()
  }
  planRef.current = planWindow

  const scheduleNow = useCallback((wait = PAGE_DEBOUNCE_MS) => {
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => { void runRef.current(false) }, wait)
  }, [])

  const onLocation = useCallback((location: PageLocation) => {
    lastLocRef.current = location
    if (!optsRef.current.enabled) return
    const start = location.start.cfi
    if (start !== currentStartRef.current) {
      currentStartRef.current = start
      optsRef.current.onPageChange?.()
      const prefetched = prefetchedRef.current.get(start)
      if (prefetched) {
        currentUnitsRef.current = prefetched.units
        currentPageKeyRef.current = prefetched.pageKey
        if (activeRef.current?.pageKey === prefetched.pageKey) promote(activeRef.current)
        else composeCurrent()
      } else {
        currentUnitsRef.current = []
        currentPageKeyRef.current = ''
        resetState({ status: 'waiting' })
      }
    }
    scheduleNow()
  }, [scheduleNow, composeCurrent, promote, resetState])

  const regenerate = useCallback(() => {
    clearTimeout(timerRef.current)
    prefetchPausedRef.current = false
    void runRef.current(true)
  }, [])

  // 开启 / 配置 / 授权变化：停在原页也要翻译
  const deps = runtimeDeps(options.runtime)
  useEffect(() => {
    if (!options.enabled) {
      stopAll()
      if (pageWindowRef.current) {
        pageWindowRef.current.window.destroy()
        pageWindowRef.current = null
      }
      windowEntriesRef.current = []
      windowBaseRef.current = ''
      prefetchedRef.current.clear()
      resetState({ status: 'off' })
      return
    }
    if (!options.ready) { resetState({ status: 'waiting' }); return }
    if (!options.runtime.ready) { resetState({ status: 'loading-config' }); return }
    if (!options.runtime.enabled) { resetState({ status: 'unconfigured', error: options.runtime.reason }); return }
    if (!options.consentOk) { resetState({ status: 'consent' }); return }
    prefetchPausedRef.current = false
    resetState({ status: 'waiting' })
    scheduleNow(0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.enabled, options.ready, deps, options.consentOk, scheduleNow])

  // 字号 / 行距 / 边距 / 窄屏变化会重新分页，旧页表作废
  useEffect(() => {
    epochRef.current += 1
    stopAll()
    windowEntriesRef.current = []
    windowBaseRef.current = ''
    prefetchedRef.current.clear()
    prefetchPausedRef.current = false
    if (pageWindowRef.current) pageWindowRef.current.window.destroy()
    if (options.enabled && options.runtime.enabled && options.consentOk) {
      resetState({ status: 'waiting' })
      scheduleNow(300)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.fontSize, options.lineHeight, options.padding, options.isNarrow, scheduleNow])

  // 换书：丢弃旧书的结果与请求
  useEffect(() => {
    lastLocRef.current = null
    currentStartRef.current = ''
    currentPageKeyRef.current = ''
    currentUnitsRef.current = []
    currentPayloadRef.current = null
    unitResultsRef.current.clear()
    unitOrderRef.current = []
    prefetchedRef.current.clear()
    windowEntriesRef.current = []
    windowBaseRef.current = ''
    restoreRef.current = null
    prefetchPausedRef.current = false
    stopAll()
    if (pageWindowRef.current) pageWindowRef.current.window.destroy()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.book.id])

  // 服务 / 模型 / 提示词变化：旧结果和预译键全部作废
  useEffect(() => {
    unitResultsRef.current.clear()
    unitOrderRef.current = []
    prefetchedRef.current.clear()
    windowEntriesRef.current = []
    windowBaseRef.current = ''
    restoreRef.current = null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.runtime.mode, options.runtime.serviceId, options.runtime.model, options.runtime.promptVersion, options.runtime.baseUrl])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      stopAll()
      clearTimeout(cooldownTimerRef.current)
      if (pageWindowRef.current) pageWindowRef.current.window.destroy()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return { state, onLocation, scheduleNow, regenerate }
}
