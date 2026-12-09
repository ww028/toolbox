import { buildMessages, type AiProfile, type ReadingInput } from './prompt'
import { normalizeBaseUrl } from '@/lib/ai/settings'

const TOTAL_TIMEOUT_MS = 120_000
const IDLE_TIMEOUT_MS = 30_000
const MAX_TOKENS = 4000
const TEMPERATURE = 0.3

export type AiErrorCode =
  | 'aborted'
  | 'network'
  | 'unauthorized'
  | 'auth_disabled'
  | 'ai_disabled'
  | 'upstream_auth'
  | 'rate_limited'
  | 'payload_too_large'
  | 'upstream'
  | 'timeout'

export class AiRequestError extends Error {
  code: AiErrorCode
  status?: number
  retryAfter?: number
  requestId?: string

  constructor(code: AiErrorCode, message: string, extra: { status?: number; retryAfter?: number; requestId?: string } = {}) {
    super(message)
    this.name = 'AiRequestError'
    this.code = code
    this.status = extra.status
    this.retryAfter = extra.retryAfter
    this.requestId = extra.requestId
  }
}

export interface StreamOptions {
  mode: 'local' | 'server'
  profile: AiProfile
  baseUrl?: string
  apiKey?: string
  model?: string
  input: ReadingInput
  signal?: AbortSignal
  onDelta?: (chunk: string) => void
}

export interface StreamResult {
  raw: string
  finishReason: string
  done: boolean
  requestId?: string
}

function retryAfterSeconds(res: Response): number | undefined {
  const raw = res.headers.get('Retry-After')
  if (!raw) return undefined
  const seconds = Number(raw)
  if (Number.isFinite(seconds) && seconds >= 0) return seconds
  const date = Date.parse(raw)
  if (Number.isFinite(date)) return Math.max(0, Math.ceil((date - Date.now()) / 1000))
  return undefined
}

function parseErrorBody(text: string): any {
  try { return JSON.parse(text) } catch { return null }
}

function serverError(res: Response, bodyText: string, requestId?: string): AiRequestError {
  const body = parseErrorBody(bodyText)
  const code = String(body?.error?.code ?? '')
  const message = String(body?.error?.message ?? '')
  const retryAfter = retryAfterSeconds(res)
  const extra = { status: res.status, retryAfter, requestId: body?.error?.requestId || requestId }
  switch (code) {
    case 'unauthenticated': return new AiRequestError('unauthorized', '请先登录后再使用 AI 阅读', extra)
    case 'auth_disabled': return new AiRequestError('auth_disabled', '登录能力未启用，AI 阅读不可用', extra)
    case 'ai_disabled': return new AiRequestError('ai_disabled', message || 'AI 阅读未配置', extra)
    case 'ai_unauthorized': return new AiRequestError('upstream_auth', message || 'AI 服务认证失败，请检查 Key 配置', extra)
    case 'ai_forbidden': return new AiRequestError('upstream_auth', message || '当前 Key 无权使用该模型，请检查 Key 或模型权限', extra)
    case 'ai_rate_limited': return new AiRequestError('rate_limited', '请求过于频繁，请稍后重试', extra)
    case 'payload_too_large': return new AiRequestError('payload_too_large', '本页内容超过上限', extra)
    case 'ai_timeout': return new AiRequestError('timeout', '翻译超时', extra)
    case 'ai_upstream_error': return new AiRequestError('upstream', 'AI 服务暂时不可用', extra)
    default:
      return new AiRequestError(res.status >= 500 ? 'upstream' : 'upstream', message || 'AI 服务暂时不可用', extra)
  }
}

function localError(res: Response, bodyText: string): AiRequestError {
  const body = parseErrorBody(bodyText)
  const message = String(body?.error?.message ?? body?.message ?? '')
  const retryAfter = retryAfterSeconds(res)
  const extra = { status: res.status, retryAfter }
  if (res.status === 401 || res.status === 403) return new AiRequestError('unauthorized', 'API Key 无效或已过期', extra)
  if (res.status === 429) return new AiRequestError('rate_limited', '免费额度触发速率限制，请稍后重试', extra)
  if (res.status === 413) return new AiRequestError('payload_too_large', '本页内容超过上限', extra)
  return new AiRequestError('upstream', message || 'AI 服务暂时不可用', extra)
}

/**
 * 两版共用：服务器代理与本地直连都返回 OpenAI 兼容 SSE。
 * 增量解码 UTF-8，兼容 CRLF、跨 chunk 行、空行分帧、注释心跳与 [DONE]。
 */
export async function streamReading(options: StreamOptions): Promise<StreamResult> {
  const controller = new AbortController()
  let timedOut = false
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  const totalTimer = setTimeout(() => { timedOut = true; controller.abort() }, TOTAL_TIMEOUT_MS)
  const touch = () => {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => { timedOut = true; controller.abort() }, IDLE_TIMEOUT_MS)
  }
  const onAbort = () => controller.abort()
  options.signal?.addEventListener('abort', onAbort, { once: true })
  touch()

  const isLocal = options.mode === 'local'
  const url = isLocal
    ? `${normalizeBaseUrl(options.baseUrl || '')}/chat/completions`
    : '/api/v1/ai/reading'
  const body = isLocal
    ? {
      model: options.model,
      messages: buildMessages(options.input),
      stream: true,
      temperature: TEMPERATURE,
      max_tokens: MAX_TOKENS,
    }
    : {
      profile: options.profile,
      bookTitle: options.input.bookTitle,
      units: options.input.units,
    }
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'text/event-stream' }
  if (isLocal && options.apiKey) headers.Authorization = `Bearer ${options.apiKey}`

  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  try {
    let res: Response
    try {
      res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
        credentials: 'same-origin',
        redirect: 'error',
      })
    } catch {
      if (options.signal?.aborted) throw new AiRequestError('aborted', '已取消')
      if (timedOut) throw new AiRequestError('timeout', '翻译超时')
      throw new AiRequestError('network', '无法连接翻译服务，请检查网络或该服务是否允许浏览器直连')
    }

    const requestId = res.headers.get('X-Request-Id') || undefined
    if (!res.ok) {
      let text = ''
      try { text = await res.text() } catch { /* 忽略 */ }
      throw isLocal ? localError(res, text) : serverError(res, text, requestId)
    }
    if (!res.body) throw new AiRequestError('upstream', '翻译服务没有返回内容')

    reader = res.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let buffer = ''
    let dataLines: string[] = []
    let raw = ''
    let finishReason = ''
    let done = false

    const dispatch = () => {
      if (!dataLines.length) return
      const data = dataLines.join('\n')
      dataLines = []
      if (data === '[DONE]') { done = true; return }
      let json: any
      try { json = JSON.parse(data) } catch { return }
      if (json?.error) {
        const message = typeof json.error === 'string' ? json.error : String(json.error.message || '翻译服务返回错误')
        throw new AiRequestError('upstream', message, { requestId })
      }
      const choice = json?.choices?.[0]
      if (!choice) return
      const delta = choice.delta?.content
      if (typeof delta === 'string' && delta) {
        raw += delta
        options.onDelta?.(delta)
      }
      if (choice.finish_reason) finishReason = String(choice.finish_reason)
    }

    const consumeLines = (text: string) => {
      buffer += text
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (line === '') { dispatch(); continue }
        if (line.startsWith(':')) continue
        if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
      }
    }

    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      touch()
      consumeLines(decoder.decode(chunk.value, { stream: true }))
    }
    consumeLines(decoder.decode())
    consumeLines('\n\n')
    dispatch()

    return { raw, finishReason, done, requestId }
  } catch (error) {
    if (error instanceof AiRequestError) throw error
    if (options.signal?.aborted) throw new AiRequestError('aborted', '已取消')
    if (timedOut) throw new AiRequestError('timeout', '翻译超时')
    throw new AiRequestError('network', '翻译连接中断，请检查网络')
  } finally {
    clearTimeout(totalTimer)
    clearTimeout(idleTimer)
    options.signal?.removeEventListener('abort', onAbort)
    if (reader) { try { await reader.cancel() } catch { /* 已结束 */ } }
  }
}
