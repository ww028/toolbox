/** 只读共享链接：生成/撤销需要登录，读取公开 */
const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api/v1'

export interface SharedDoc {
  title: string
  filename: string
  content: string
  size: number
  updatedAt: string
}

export interface ShareLink {
  token: string
  path: string
}

async function fail(res: Response): Promise<Error> {
  try {
    const body = (await res.json()) as { error?: { message?: string } }
    return new Error(body.error?.message ?? `请求失败（${res.status}）`)
  } catch {
    return new Error(`请求失败（${res.status}）`)
  }
}

export async function createShare(id: number): Promise<ShareLink> {
  const res = await fetch(`${BASE}/files/${id}/share`, { method: 'POST', credentials: 'same-origin' })
  if (!res.ok) throw await fail(res)
  return (await res.json()) as ShareLink
}

export async function revokeShare(id: number): Promise<void> {
  const res = await fetch(`${BASE}/files/${id}/share`, { method: 'DELETE', credentials: 'same-origin' })
  if (!res.ok && res.status !== 404) throw await fail(res)
}

export async function getShared(token: string): Promise<SharedDoc> {
  const res = await fetch(`${BASE}/share/${token}`)
  if (!res.ok) throw await fail(res)
  return (await res.json()) as SharedDoc
}
