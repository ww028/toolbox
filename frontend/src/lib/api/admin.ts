/** 管理后台接口：账号列表与配额调整，仅 role=admin 可用 */
import { BASE, parseError } from './client'
import type { Usage } from './auth'

export interface AdminAccount extends Usage {
  uid: string
  email: string
  role: 'admin' | 'member'
  createdAt: string
  lastLoginAt: string
}

export interface AccountPage {
  items: AdminAccount[]
  total: number
  page: number
  pageSize: number
  defaultQuotaMB: number
}

export async function listAccounts(params: { q?: string; page?: number; pageSize?: number } = {}): Promise<AccountPage> {
  const query = new URLSearchParams()
  if (params.q) query.set('q', params.q)
  if (params.page) query.set('page', String(params.page))
  if (params.pageSize) query.set('pageSize', String(params.pageSize))
  const suffix = query.toString()
  const res = await fetch(`${BASE}/admin/accounts${suffix ? `?${suffix}` : ''}`, { credentials: 'same-origin' })
  if (!res.ok) throw await parseError(res)
  return (await res.json()) as AccountPage
}

export async function patchAccount(
  uid: string,
  body: { quotaMB?: number; role?: 'admin' | 'member' },
): Promise<Usage> {
  const res = await fetch(`${BASE}/admin/accounts/${encodeURIComponent(uid)}`, {
    method: 'PATCH',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await parseError(res)
  return (await res.json()) as Usage
}
