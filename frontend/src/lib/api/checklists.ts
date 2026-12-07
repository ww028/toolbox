/** 出行清单（服务器版）：全部接口按登录账号隔离。 */
import { BASE, parseError } from './client'
import type {
  Checklist,
  ChecklistDraft,
  ChecklistRepository,
  ChecklistRun,
} from '@/tools/packing-list/types'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  })
  if (!res.ok) throw await parseError(res)
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export const httpChecklistRepository: ChecklistRepository = {
  async list() {
    const body = await request<{ items: Checklist[] }>('/checklists')
    return body.items ?? []
  },

  get(id) {
    return request<Checklist>(`/checklists/${id}`)
  },

  create(draft: ChecklistDraft) {
    return request<Checklist>('/checklists', {
      method: 'POST',
      body: JSON.stringify({ name: draft.name, groups: draft.groups }),
    })
  },

  update(id, draft, baseRevision) {
    return request<Checklist>(`/checklists/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ name: draft.name, groups: draft.groups, baseRevision }),
    })
  },

  remove(id) {
    return request<void>(`/checklists/${id}`, { method: 'DELETE' })
  },

  saveState(id, checked) {
    return request<Checklist>(`/checklists/${id}/state`, {
      method: 'PUT',
      body: JSON.stringify({ checked }),
    })
  },

  resetState(id) {
    return request<void>(`/checklists/${id}/state`, { method: 'DELETE' })
  },

  complete(id) {
    return request<ChecklistRun>(`/checklists/${id}/complete`, { method: 'POST' })
  },

  async listRuns(id) {
    const body = await request<{ items: ChecklistRun[] }>(`/checklists/${id}/runs`)
    return body.items ?? []
  },

  removeRun(id, runId) {
    return request<void>(`/checklists/${id}/runs/${runId}`, { method: 'DELETE' })
  },
}
