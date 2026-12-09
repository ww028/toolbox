import { BASE, parseError } from './client'

export interface ServerAiProfile {
  model?: string
  promptVersion?: string
  serviceId?: string
}

export interface ServerAiConfig {
  enabled: boolean
  serverKeyEnabled?: boolean
  userKeyEnabled?: boolean
  userKeySet?: boolean
  model?: string
  promptVersion?: string
  recipientHost?: string
  serviceId?: string
  profiles?: Record<string, ServerAiProfile>
}

export async function getServerAiConfig(): Promise<ServerAiConfig> {
  const res = await fetch(`${BASE}/ai/config`, { credentials: 'same-origin' })
  if (!res.ok) throw await parseError(res)
  return (await res.json()) as ServerAiConfig
}

export async function saveUserAiKey(key: string): Promise<void> {
  const res = await fetch(`${BASE}/ai/key`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key }),
  })
  if (!res.ok) throw await parseError(res)
}

export async function clearUserAiKey(): Promise<void> {
  const res = await fetch(`${BASE}/ai/key`, {
    method: 'DELETE',
    credentials: 'same-origin',
  })
  if (!res.ok) throw await parseError(res)
}
