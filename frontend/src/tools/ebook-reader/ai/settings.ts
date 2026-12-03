export const DEFAULT_BASE_URL = 'https://api.siliconflow.cn/v1'
export const DEFAULT_MODEL = 'Qwen/Qwen2.5-7B-Instruct'

/** 发送范围扩大到「本页 + 后面最多 5 页」，旧同意不沿用 */
export const AI_NOTICE_VERSION = 'send-v2'

const SETTINGS_KEY = 'toolbox-ebook-ai-settings'
const LOCAL_KEYS = 'toolbox-ebook-ai-keys'
const SESSION_KEYS = 'toolbox-ebook-ai-session-keys'
const CONSENT_KEY = 'toolbox-ebook-ai-consent'

export interface LocalAiSettings {
  baseUrl: string
  model: string
  rememberKey: boolean
}

export interface AiConsent {
  noticeVersion: string
  mode: 'local' | 'server'
  recipient: string
  serviceId?: string
  acceptedAt: number
}

export interface ConsentContext {
  mode: 'local' | 'server'
  recipient: string
  serviceId?: string
}

export function normalizeBaseUrl(raw: string): string {
  const value = (raw || '').trim()
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return DEFAULT_BASE_URL
    url.hash = ''
    url.search = ''
    return url.toString().replace(/\/+$/, '')
  } catch {
    return DEFAULT_BASE_URL
  }
}

export function isUsableBaseUrl(raw: string): boolean {
  try {
    const url = new URL((raw || '').trim())
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}

export function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host
  } catch {
    return ''
  }
}

export function loadLocalSettings(): LocalAiSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')
    return {
      baseUrl: normalizeBaseUrl(typeof raw.baseUrl === 'string' ? raw.baseUrl : DEFAULT_BASE_URL),
      model: typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim() : DEFAULT_MODEL,
      rememberKey: raw.rememberKey === true,
    }
  } catch {
    return { baseUrl: DEFAULT_BASE_URL, model: DEFAULT_MODEL, rememberKey: false }
  }
}

export function saveLocalSettings(settings: LocalAiSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      baseUrl: normalizeBaseUrl(settings.baseUrl),
      model: settings.model.trim() || DEFAULT_MODEL,
      rememberKey: settings.rememberKey,
    }))
  } catch { /* 隐私模式等场景忽略 */ }
}

function readKeyMap(storage: Storage | undefined, name: string): Record<string, string> {
  try {
    const raw = JSON.parse(storage?.getItem(name) || '{}')
    return raw && typeof raw === 'object' ? raw as Record<string, string> : {}
  } catch {
    return {}
  }
}

function writeKeyMap(storage: Storage | undefined, name: string, map: Record<string, string>) {
  try { storage?.setItem(name, JSON.stringify(map)) } catch { /* 忽略 */ }
}

function sessionStorageSafe(): Storage | undefined {
  try { return window.sessionStorage } catch { return undefined }
}

/** Key 按服务地址分别保存：地址变了自然拿不到旧 Key，不会把旧 Key 发到新地址 */
export function getKeyForBase(baseUrl: string): string {
  const base = normalizeBaseUrl(baseUrl)
  const session = readKeyMap(sessionStorageSafe(), SESSION_KEYS)
  if (session[base]) return session[base]
  return readKeyMap(localStorage, LOCAL_KEYS)[base] || ''
}

export function hasKeyForBase(baseUrl: string): boolean {
  return Boolean(getKeyForBase(baseUrl))
}

export function saveKeyForBase(baseUrl: string, key: string, remember: boolean) {
  const base = normalizeBaseUrl(baseUrl)
  const value = key.trim()
  const local = readKeyMap(localStorage, LOCAL_KEYS)
  const session = readKeyMap(sessionStorageSafe(), SESSION_KEYS)
  if (!value) {
    delete local[base]
    delete session[base]
  } else if (remember) {
    local[base] = value
    delete session[base]
  } else {
    session[base] = value
    delete local[base]
  }
  writeKeyMap(localStorage, LOCAL_KEYS, local)
  writeKeyMap(sessionStorageSafe(), SESSION_KEYS, session)
}

export function forgetKeyForBase(baseUrl: string) {
  saveKeyForBase(baseUrl, '', false)
}

export function loadConsent(): AiConsent | null {
  try {
    const raw = JSON.parse(localStorage.getItem(CONSENT_KEY) || 'null')
    if (!raw || typeof raw !== 'object') return null
    if (typeof raw.noticeVersion !== 'string' || (raw.mode !== 'local' && raw.mode !== 'server')) return null
    return {
      noticeVersion: raw.noticeVersion,
      mode: raw.mode,
      recipient: typeof raw.recipient === 'string' ? raw.recipient : '',
      serviceId: typeof raw.serviceId === 'string' ? raw.serviceId : undefined,
      acceptedAt: typeof raw.acceptedAt === 'number' ? raw.acceptedAt : 0,
    }
  } catch {
    return null
  }
}

export function saveConsent(consent: AiConsent) {
  try { localStorage.setItem(CONSENT_KEY, JSON.stringify(consent)) } catch { /* 忽略 */ }
}

export function clearConsent() {
  try { localStorage.removeItem(CONSENT_KEY) } catch { /* 忽略 */ }
}

export function isConsentValid(consent: AiConsent | null, context: ConsentContext): boolean {
  if (!consent) return false
  if (consent.noticeVersion !== AI_NOTICE_VERSION) return false
  if (consent.mode !== context.mode) return false
  if (consent.recipient !== context.recipient) return false
  if (context.serviceId && consent.serviceId !== context.serviceId) return false
  return true
}
