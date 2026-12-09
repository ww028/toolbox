export const DEFAULT_BASE_URL = 'https://api.siliconflow.cn/v1'
export const DEFAULT_MODEL = 'Qwen/Qwen2.5-7B-Instruct'
export const AI_MODEL_SUGGESTIONS = [DEFAULT_MODEL]

/** 发送范围为「当前页 + 页首/页尾跨页段落」，旧同意不沿用 */
export const AI_NOTICE_VERSION = 'send-v4'

const SETTINGS_KEY = 'toolbox-ai-settings'
const LOCAL_KEYS = 'toolbox-ai-keys'
const SESSION_KEYS = 'toolbox-ai-session-keys'
const CONSENT_KEY = 'toolbox-ai-consent'

const LEGACY_SETTINGS_KEYS = ['toolbox-ebook-ai-settings', 'toolbox-packing-ai-settings']
const LEGACY_KEY_SETS = [
  { local: 'toolbox-ebook-ai-keys', session: 'toolbox-ebook-ai-session-keys' },
  { local: 'toolbox-packing-ai-keys', session: 'toolbox-packing-ai-session-keys' },
]
const LEGACY_CONSENT_KEY = 'toolbox-ebook-ai-consent'

export interface AiSettings {
  baseUrl: string
  model: string
  rememberKey: boolean
}

/** 兼容电子书旧类型名 */
export type LocalAiSettings = AiSettings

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

function parseSettings(raw: unknown): AiSettings | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Partial<AiSettings>
  return {
    baseUrl: normalizeBaseUrl(typeof value.baseUrl === 'string' ? value.baseUrl : DEFAULT_BASE_URL),
    model: typeof value.model === 'string' && value.model.trim() ? value.model.trim() : DEFAULT_MODEL,
    rememberKey: value.rememberKey === true,
  }
}

export function loadAiSettings(): AiSettings {
  try {
    const current = parseSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'))
    if (current) return current
    for (const key of LEGACY_SETTINGS_KEYS) {
      const legacy = parseSettings(JSON.parse(localStorage.getItem(key) || 'null'))
      if (legacy) {
        saveAiSettings(legacy)
        return legacy
      }
    }
  } catch {
    // 隐私模式或损坏数据时使用默认值
  }
  return { baseUrl: DEFAULT_BASE_URL, model: DEFAULT_MODEL, rememberKey: false }
}

export function saveAiSettings(settings: AiSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      baseUrl: normalizeBaseUrl(settings.baseUrl),
      model: settings.model.trim() || DEFAULT_MODEL,
      rememberKey: settings.rememberKey,
    }))
  } catch {
    // 忽略存储失败
  }
}

/** 兼容电子书旧调用名 */
export const loadLocalSettings = loadAiSettings
export const saveLocalSettings = saveAiSettings

function readKeyMap(storage: Storage | undefined, name: string): Record<string, string> {
  try {
    const raw = JSON.parse(storage?.getItem(name) || '{}')
    return raw && typeof raw === 'object' ? raw as Record<string, string> : {}
  } catch {
    return {}
  }
}

function writeKeyMap(storage: Storage | undefined, name: string, map: Record<string, string>) {
  try {
    storage?.setItem(name, JSON.stringify(map))
  } catch {
    // 忽略
  }
}

function sessionStorageSafe(): Storage | undefined {
  try {
    return window.sessionStorage
  } catch {
    return undefined
  }
}

/** 按 Base URL 区分 Key；首次读取旧模块的 Key 时迁移到统一配置。 */
export function getKeyForBase(baseUrl: string): string {
  const base = normalizeBaseUrl(baseUrl)
  const session = readKeyMap(sessionStorageSafe(), SESSION_KEYS)
  if (session[base]) return session[base]
  const local = readKeyMap(localStorage, LOCAL_KEYS)
  if (local[base]) return local[base]

  for (const legacy of LEGACY_KEY_SETS) {
    const legacySession = readKeyMap(sessionStorageSafe(), legacy.session)
    if (legacySession[base]) {
      writeKeyMap(sessionStorageSafe(), SESSION_KEYS, { ...session, [base]: legacySession[base] })
      return legacySession[base]
    }
    const legacyLocal = readKeyMap(localStorage, legacy.local)
    if (legacyLocal[base]) {
      writeKeyMap(localStorage, LOCAL_KEYS, { ...local, [base]: legacyLocal[base] })
      return legacyLocal[base]
    }
  }
  return ''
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
    const parse = (raw: string) => {
      const value = JSON.parse(raw || 'null')
      if (!value || typeof value !== 'object') return null
      if (typeof value.noticeVersion !== 'string' || (value.mode !== 'local' && value.mode !== 'server')) return null
      return {
        noticeVersion: value.noticeVersion,
        mode: value.mode,
        recipient: typeof value.recipient === 'string' ? value.recipient : '',
        serviceId: typeof value.serviceId === 'string' ? value.serviceId : undefined,
        acceptedAt: typeof value.acceptedAt === 'number' ? value.acceptedAt : 0,
      } as AiConsent
    }
    const current = parse(localStorage.getItem(CONSENT_KEY) || 'null') ?? parse(localStorage.getItem(LEGACY_CONSENT_KEY) || 'null')
    if (current) {
      saveConsent(current)
      return current
    }
  } catch {
    return null
  }
  return null
}

export function saveConsent(consent: AiConsent) {
  try {
    localStorage.setItem(CONSENT_KEY, JSON.stringify(consent))
  } catch {
    // 忽略
  }
}

export function clearConsent() {
  try {
    localStorage.removeItem(CONSENT_KEY)
  } catch {
    // 忽略
  }
}

export function isConsentValid(consent: AiConsent | null, context: ConsentContext): boolean {
  if (!consent) return false
  if (consent.noticeVersion !== AI_NOTICE_VERSION) return false
  if (consent.mode !== context.mode) return false
  if (consent.recipient !== context.recipient) return false
  if (context.serviceId && consent.serviceId !== context.serviceId) return false
  return true
}
