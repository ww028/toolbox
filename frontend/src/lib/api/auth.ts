/** 登录相关接口：同源 Cookie，前端只关心结果，不保存 token */
const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api/v1'

export interface Usage {
  quotaBytes: number
  usedBytes: number
  documentBytes: number
  imageBytes: number
  versionBytes: number
  ebookBytes: number
  documentCount: number
  imageCount: number
  versionCount: number
  ebookCount: number
}

export interface Me {
  authenticated: boolean
  enabled: boolean
  email?: string
  uid?: string
  role?: 'admin' | 'member'
  quota?: Usage | null
  devLoginEnabled?: boolean
  sso?: boolean
}

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly retryAfter?: number,
  ) {
    super(message)
    this.name = 'AuthError'
  }
}

async function parse(res: Response): Promise<AuthError> {
  let code = 'unknown'
  let message = `请求失败（${res.status}）`
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string } }
    code = body.error?.code ?? code
    message = body.error?.message ?? message
  } catch {
    // 响应不是 JSON 时保留状态码文案
  }
  const retryAfter = Number(res.headers.get('Retry-After') ?? '') || undefined
  return new AuthError(message, res.status, code, retryAfter)
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await parse(res)
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export async function getMe(): Promise<Me> {
  const res = await fetch(`${BASE}/auth/me`, { credentials: 'same-origin' })
  if (!res.ok) throw await parse(res)
  return (await res.json()) as Me
}

export function requestLoginCode(email: string) {
  return post<{ ok: boolean; expiresIn: number; retryAfter: number }>('/auth/request', { email })
}

export function verifyLoginCode(email: string, code: string) {
  return post<{ ok: boolean; email: string; uid: string }>('/auth/verify', { email, code })
}

export function devLogin(email: string) {
  return post<{ ok: boolean; email: string; uid: string }>('/auth/dev-login', { email })
}

export async function logout(): Promise<void> {
  await post<void>('/auth/logout', {})
}
