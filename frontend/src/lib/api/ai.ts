import { BASE, parseError } from './client'

export interface ServerAiProfile {
  model?: string
  promptVersion?: string
  serviceId?: string
}

export interface ServerAiConfig {
  enabled: boolean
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
