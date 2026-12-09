import { useCallback, useEffect, useRef, useState } from 'react'
import type { Book } from '../library'
import { AiRequestError, streamReading } from './client'
import { getUnits, putUnit, translationKey } from './cache'
import { extractPage, type PageLocation, type PagePayload, type PageUnit, type SentenceOrigin } from './extract'
import { parseUnitOutput, type AiProfile, type ParsedReading, type ParsedSentence } from './prompt'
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

export interface AiSentenceView {
  translation: string
  origin: SentenceOrigin
}

export interface AiUnitView {
  key: string
  translation: string
  note: string
  status: 'waiting' | 'streaming' | 'done' | 'error'
  startsBeforePage: boolean
  endsAfterPage: boolean
  /** 句级译文；模型未按【句N】输出时为空，回退到整段底色 */
  sentences: AiSentenceView[]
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

interface UnitSentenceResult {
  text: string
  translation: string
  origin: SentenceOrigin
}

interface UnitResult {
  key: string
  unit: PageUnit
  translation: string
  note: string
  sentences: UnitSentenceResult[] | null
  status: 'streaming' | 'done' | 'error'
  finishReason: string
  done: boolean
  cached: boolean
  requestId: string
  incomplete: boolean
  error: string
}

interface PageUnitState extends PageUnit { key: string }

interface PageTask {
  pageKey: string
  payload: PagePayload
  requestUnits: PageUnitState[]
  controller: AbortController
  raw: string
  fallback?: ParsedReading
  flushTimer?: ReturnType<typeof setTimeout>
  aborted: boolean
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

const PAGE_DEBOUNCE_MS = 300
const MAX_UNIT_RESULTS = 400
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

function errorText(error: AiRequestError, mode: 'local' | 'server'): string {
  switch (error.code) {
    case 'unauthorized':
      return mode === 'local' ? 'API Key 无效或已过期' : '请先登录后再使用 AI 阅读'
    case 'auth_disabled':
      return '登录能力未启用，AI 阅读不可用'
    case 'ai_disabled':
      return error.message || 'AI 阅读未配置'
    case 'upstream_auth':
      return error.message || 'AI 服务认证失败，请检查 Key 配置'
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

const denseText = (value: string) => value.replace(/\s+/g, '')

/** 把模型按【句N】返回的译文合并到当前页的句子来源上 */
function mergeParsedSentences(
  unit: PageUnitState,
  parsed: ParsedSentence[] | undefined,
  requireAll: boolean,
): UnitSentenceResult[] | null {
  if (!unit.sentences.length) return null
  const byIndex = new Map((parsed ?? []).map(sentence => [sentence.index, sentence.translation]))
  if (requireAll && !unit.sentences.every((_, index) => byIndex.has(index + 1))) return null
  if (!requireAll && !byIndex.size) return null
  return unit.sentences.map((source, index) => ({
    text: source.text,
    origin: source.origin,
    translation: byIndex.get(index + 1) ?? '',
  }))
}

/** 跨页复用缓存时，只复用句子正文和译文；来源页按当前页重新计算 */
function mergeCachedSentences(
  unit: PageUnitState,
  cached: { text: string; translation: string }[] | undefined,
): UnitSentenceResult[] | null {
  if (!cached || cached.length !== unit.sentences.length) return null
  if (!unit.sentences.every((source, index) => denseText(source.text) === denseText(cached[index].text))) return null
  return unit.sentences.map((source, index) => ({
    text: source.text,
    origin: source.origin,
    translation: cached[index].translation,
  }))
}

function requestUnitText(unit: PageUnitState): string {
  if (!unit.sentences.length) return unit.text
  return unit.sentences.map((sentence, index) => `【句${index + 1}】${sentence.text}`).join('\n')
}

/** 渲染时始终用当前页重新计算的句子来源，避免沿用上一页的 prev/next */
function viewSentences(unit: PageUnitState, result: UnitResult | undefined): AiSentenceView[] {
  const sentences = result?.sentences
  if (!sentences || sentences.length !== unit.sentences.length) return []
  if (!unit.sentences.every((source, index) => denseText(source.text) === denseText(sentences[index].text))) return []
  return unit.sentences.map((source, index) => ({
    translation: sentences[index].translation,
    origin: source.origin,
  }))
}

/** 以当前排版重新取一次可见页范围，避免字号或 AI 分栏后沿用旧的 end CFI */
function currentLocation(rendition: any): PageLocation | null {
  try {
    const live = rendition?.currentLocation?.()
    if (live?.start?.cfi && live?.end?.cfi) return live as PageLocation
  } catch {
    // 视图尚未就绪时回退到最近一次 relocated 位置
  }
  return null
}

/**
 * 当前页的翻译调度：
 * - 只发送当前页可见文字；单元文本在提取时已裁剪到本页范围
 * - 缺失单元合并成一次请求，翻页后旧请求立即中止
 * - 单元缓存按页内文本复用，翻回前页不重复请求
 */
export function useAiReading(options: Options) {
  const [state, setState] = useState<AiViewState>(EMPTY)
  const optsRef = useRef(options)
  optsRef.current = options

  const mountedRef = useRef(true)
  const lastLocRef = useRef<PageLocation | null>(null)
  const currentStartRef = useRef('')
  const currentUnitsRef = useRef<PageUnitState[]>([])
  const currentPayloadRef = useRef<PagePayload | null>(null)
  const epochRef = useRef(0)
  const runTokenRef = useRef(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const activeRef = useRef<PageTask | null>(null)
  const unitResultsRef = useRef<Map<string, UnitResult>>(new Map())
  const unitOrderRef = useRef<string[]>([])
  const cooldownUntilRef = useRef(0)
  const restoreRef = useRef<Map<string, UnitResult> | null>(null)
  const runRef = useRef<(force: boolean) => Promise<void>>(async () => {})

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

  async function unitKey(unit: PageUnit): Promise<string> {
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
    const hash = await translationKey(parts)
    return hash ?? `mem|${parts.join('\u0001')}`
  }

  async function prepareUnits(payload: PagePayload): Promise<PageUnitState[]> {
    return Promise.all(payload.units.map(async unit => ({
      ...unit,
      key: await unitKey(unit),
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

  function inFlightKeys(): Set<string> {
    const keys = new Set<string>()
    activeRef.current?.requestUnits.forEach(unit => keys.add(unit.key))
    return keys
  }

  function composeCurrent(notice = '') {
    const units = currentUnitsRef.current
    if (!units.length) return

    const views: AiUnitView[] = units.map(unit => {
      const result = unitResultsRef.current.get(unit.key)
      return {
        key: unit.key,
        translation: result?.translation ?? '',
        note: result?.note ?? '',
        status: result ? (result.status === 'done' ? 'done' : result.status === 'error' ? 'error' : 'streaming') : 'waiting',
        startsBeforePage: unit.startsBeforePage,
        endsAfterPage: unit.endsAfterPage,
        sentences: viewSentences(unit, result),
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
      truncated: currentPayloadRef.current?.truncated ?? false,
      incomplete: results.some(result => result?.incomplete),
      model: optsRef.current.runtime.model,
      requestId: results.find(result => result?.requestId)?.requestId ?? '',
    })
  }

  function scheduleFlush(task: PageTask) {
    if (task.flushTimer) return
    task.flushTimer = setTimeout(() => {
      task.flushTimer = undefined
      if (touchesCurrent(task.requestUnits)) composeCurrent()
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
      sentences: result.sentences?.map(sentence => ({ text: sentence.text, translation: sentence.translation })),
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
            sentences: mergeCachedSentences(unit, record.sentences),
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

  function stopAll() {
    clearTimeout(timerRef.current)
    abortActive()
    runTokenRef.current += 1
  }

  function startCooldown(seconds: number) {
    cooldownUntilRef.current = Date.now() + Math.max(1, Math.ceil(seconds)) * 1000
  }

  function startPageTask(payload: PagePayload, requestUnits: PageUnitState[], pageKey: string) {
    const o = optsRef.current
    const task: PageTask = {
      pageKey,
      payload,
      requestUnits,
      controller: new AbortController(),
      raw: '',
      aborted: false,
    }
    activeRef.current = task
    requestUnits.forEach(unit => {
      const known = unitResultsRef.current.get(unit.key)
      if (known?.status === 'done') return
      rememberUnit({
        key: unit.key,
        unit,
        translation: '',
        note: '',
        sentences: null,
        status: 'streaming',
        finishReason: '',
        done: false,
        cached: false,
        requestId: '',
        incomplete: false,
        error: '',
      })
    })
    composeCurrent()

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
            units: requestUnits.map((unit, index) => ({ index: index + 1, text: requestUnitText(unit) })),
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
                known.sentences = mergeParsedSentences(unit, parsedUnit.sentences, false)
                known.status = 'streaming'
              } else {
                rememberUnit({
                  key: unit.key,
                  unit,
                  translation: parsedUnit.translation,
                  note: parsedUnit.note,
                  sentences: mergeParsedSentences(unit, parsedUnit.sentences, false),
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
              sentences: mergeParsedSentences(unit, parsedUnit.sentences, true),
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

        if (touchesCurrent(requestUnits)) {
          composeCurrent(parsed.fallback ? '模型未按单元返回，已整段显示；可重试' : '')
        }
        if (restoreRef.current) restoreRef.current = null
      } catch (error) {
        if (task.aborted) return
        const aiError = error instanceof AiRequestError ? error : new AiRequestError('upstream', 'AI 服务暂时不可用')
        if (aiError.code === 'aborted') return
        if (aiError.code === 'rate_limited') startCooldown(aiError.retryAfter ?? 30)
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
              sentences: null,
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
        if (touchesCurrent(requestUnits)) {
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
      }
    })()
  }

  async function runCurrent(force: boolean) {
    const o = optsRef.current
    if (!o.enabled) return
    if (!o.ready) { resetState({ status: 'waiting' }); return }
    if (!o.runtime.ready) { resetState({ status: 'loading-config' }); return }
    if (!o.runtime.enabled) { resetState({ status: 'unconfigured', error: o.runtime.reason }); return }
    if (!o.consentOk) { resetState({ status: 'consent' }); return }
    const loc = currentLocation(o.rendition) ?? lastLocRef.current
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

    let extracted = await extractPage(o.book, rendition, loc, o.book.title, { viewerEl: o.viewerEl })
    if (token !== runTokenRef.current || epoch !== epochRef.current || !o.enabled) return
    if (!extracted.ok && extracted.reason === 'unlocated') {
      await delay(250)
      if (token !== runTokenRef.current) return
      extracted = await extractPage(o.book, rendition, loc, o.book.title, { viewerEl: o.viewerEl })
    }
    if (!extracted.ok) {
      if (extracted.reason === 'unsupported') {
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

    const missing = await resolveUnits(units, force)
    if (token !== runTokenRef.current || epoch !== epochRef.current) return

    if (!force && !missing.length) {
      composeCurrent()
      return
    }
    if (!force && activeRef.current?.pageKey === pageKey) {
      composeCurrent()
      return
    }
    if (!force) restoreRef.current = null

    if (activeRef.current) abortActive()
    startPageTask(payload, force ? units : missing.length ? missing : units, pageKey)
  }
  runRef.current = runCurrent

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
      currentUnitsRef.current = []
      currentPayloadRef.current = null
      abortActive()
      resetState({ status: 'waiting' })
    }
    scheduleNow()
  }, [scheduleNow, abortActive, resetState])

  const regenerate = useCallback(() => {
    clearTimeout(timerRef.current)
    void runRef.current(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 开启 / 配置 / 授权变化：停在原页也要翻译
  const deps = runtimeDeps(options.runtime)
  useEffect(() => {
    if (!options.enabled) {
      stopAll()
      resetState({ status: 'off' })
      return
    }
    if (!options.ready) { resetState({ status: 'waiting' }); return }
    if (!options.runtime.ready) { resetState({ status: 'loading-config' }); return }
    if (!options.runtime.enabled) { resetState({ status: 'unconfigured', error: options.runtime.reason }); return }
    if (!options.consentOk) { resetState({ status: 'consent' }); return }
    resetState({ status: 'waiting' })
    scheduleNow(0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.enabled, options.ready, deps, options.consentOk, scheduleNow])

  // 字号 / 行距 / 边距 / 窄屏变化会重新分页，旧结果作废
  useEffect(() => {
    epochRef.current += 1
    stopAll()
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
    currentUnitsRef.current = []
    currentPayloadRef.current = null
    unitResultsRef.current.clear()
    unitOrderRef.current = []
    restoreRef.current = null
    stopAll()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.book.id])

  // 服务 / 模型 / 提示词变化：旧结果全部作废
  useEffect(() => {
    unitResultsRef.current.clear()
    unitOrderRef.current = []
    restoreRef.current = null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.runtime.mode, options.runtime.serviceId, options.runtime.model, options.runtime.promptVersion, options.runtime.baseUrl])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      stopAll()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return { state, onLocation, scheduleNow, regenerate }
}
