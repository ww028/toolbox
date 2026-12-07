import { ApiError } from '@/lib/api/client'
import { request, transaction } from '@/lib/repo/idb'
import type {
  Checklist,
  ChecklistDraft,
  ChecklistGroup,
  ChecklistRepository,
  ChecklistRun,
  ImportResult,
  RunSummary,
} from './types'
import { collectUnchecked, countItems, countPacked, sanitizeChecked } from './utils'

const DB_NAME = 'toolbox-checklists'

interface LocalChecklistRecord {
  id: number
  name: string
  groups: ChecklistGroup[]
  revision: number
  checked: Record<string, boolean>
  startedAt: string | null
  createdAt: string
  updatedAt: string
}

interface LocalRunRecord {
  id: number
  checklistId: number
  checklistName: string
  startedAt: string | null
  completedAt: string
  total: number
  packed: number
  unchecked: ChecklistRun['unchecked']
}

let connection: Promise<IDBDatabase> | undefined

function openDB(): Promise<IDBDatabase> {
  if (connection) return connection
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new ApiError('浏览器本地存储不可用', 0, 'storage_unavailable'))
  }
  connection = new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open(DB_NAME, 1)
    opening.onupgradeneeded = () => {
      const db = opening.result
      if (!db.objectStoreNames.contains('checklists')) {
        db.createObjectStore('checklists', { keyPath: 'id', autoIncrement: true })
      }
      if (!db.objectStoreNames.contains('runs')) {
        db.createObjectStore('runs', { keyPath: 'id', autoIncrement: true }).createIndex('checklistId', 'checklistId')
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' })
      }
    }
    opening.onerror = () => reject(opening.error ?? new Error('浏览器本地存储不可用'))
    opening.onsuccess = () => {
      const db = opening.result
      db.onversionchange = () => {
        db.close()
        connection = undefined
      }
      resolve(db)
    }
  }).catch((error) => {
    connection = undefined
    throw error
  })
  return connection
}

function notFound(): never {
  throw new ApiError('清单不存在', 404, 'not_found')
}

function conflict(): never {
  throw new ApiError('清单已被其他页面修改，请刷新后重试', 409, 'conflict')
}

function toChecklist(record: LocalChecklistRecord, lastRun: RunSummary | null): Checklist {
  return {
    id: record.id,
    name: record.name,
    groups: record.groups,
    revision: record.revision,
    checked: record.checked ?? {},
    startedAt: record.startedAt ?? null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    itemCount: countItems(record.groups),
    packedCount: countPacked(record.groups, record.checked ?? {}),
    lastRun,
  }
}

function toRunSummary(run: LocalRunRecord): RunSummary {
  return {
    id: run.id,
    completedAt: run.completedAt,
    total: run.total,
    packed: run.packed,
    uncheckedCount: run.unchecked.length,
  }
}

function toRun(run: LocalRunRecord): ChecklistRun {
  return {
    ...toRunSummary(run),
    checklistId: run.checklistId,
    checklistName: run.checklistName,
    startedAt: run.startedAt,
    unchecked: run.unchecked,
  }
}

async function readAll(): Promise<{ checklists: LocalChecklistRecord[]; runs: LocalRunRecord[] }> {
  return transaction(await openDB(), ['checklists', 'runs'], 'readonly', async (tx) => ({
    checklists: await request<LocalChecklistRecord[]>(tx.objectStore('checklists').getAll()),
    runs: await request<LocalRunRecord[]>(tx.objectStore('runs').getAll()),
  }))
}

function latestRuns(runs: LocalRunRecord[]): Map<number, LocalRunRecord> {
  const latest = new Map<number, LocalRunRecord>()
  for (const run of runs) {
    const current = latest.get(run.checklistId)
    if (!current || run.id > current.id) latest.set(run.checklistId, run)
  }
  return latest
}

function normalizeName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) throw new ApiError('清单名称不能为空', 400, 'invalid_argument')
  return trimmed
}

export const localChecklistRepository: ChecklistRepository = {
  async list() {
    const { checklists, runs } = await readAll()
    const latest = latestRuns(runs)
    return checklists
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id)
      .map((record) => {
        const last = latest.get(record.id)
        return toChecklist(record, last ? toRunSummary(last) : null)
      })
  },

  async get(id) {
    return transaction(await openDB(), ['checklists', 'runs'], 'readonly', async (tx) => {
      const record = await request<LocalChecklistRecord | undefined>(tx.objectStore('checklists').get(id))
      if (!record) notFound()
      const runs = await request<LocalRunRecord[]>(tx.objectStore('runs').index('checklistId').getAll(id))
      const last = runs.reduce<LocalRunRecord | undefined>(
        (current, run) => (!current || run.id > current.id ? run : current),
        undefined,
      )
      return toChecklist(record, last ? toRunSummary(last) : null)
    })
  },

  async create(draft: ChecklistDraft) {
    const name = normalizeName(draft.name)
    const now = new Date().toISOString()
    const record = {
      name,
      groups: draft.groups,
      revision: 1,
      checked: {},
      startedAt: null,
      createdAt: now,
      updatedAt: now,
    }
    const id = await transaction(await openDB(), ['checklists'], 'readwrite', async (tx) => {
      const key = await request(tx.objectStore('checklists').add(record))
      return Number(key)
    })
    return toChecklist({ ...record, id }, null)
  },

  async update(id, draft, baseRevision) {
    const name = normalizeName(draft.name)
    return transaction(await openDB(), ['checklists'], 'readwrite', async (tx) => {
      const store = tx.objectStore('checklists')
      const record = await request<LocalChecklistRecord | undefined>(store.get(id))
      if (!record) notFound()
      if (record.revision !== baseRevision) conflict()
      const updated: LocalChecklistRecord = {
        ...record,
        name,
        groups: draft.groups,
        revision: record.revision + 1,
        updatedAt: new Date().toISOString(),
      }
      await request(store.put(updated))
      return toChecklist(updated, null)
    })
  },

  async remove(id) {
    await transaction(await openDB(), ['checklists', 'runs'], 'readwrite', async (tx) => {
      const checklistStore = tx.objectStore('checklists')
      const record = await request<LocalChecklistRecord | undefined>(checklistStore.get(id))
      if (!record) notFound()
      const runStore = tx.objectStore('runs')
      const keys = await request<IDBValidKey[]>(runStore.index('checklistId').getAllKeys(id))
      for (const key of keys) await request(runStore.delete(key))
      await request(checklistStore.delete(id))
    })
  },

  async saveState(id, checked) {
    return transaction(await openDB(), ['checklists'], 'readwrite', async (tx) => {
      const store = tx.objectStore('checklists')
      const record = await request<LocalChecklistRecord | undefined>(store.get(id))
      if (!record) notFound()
      const now = new Date().toISOString()
      const updated: LocalChecklistRecord = {
        ...record,
        checked: sanitizeChecked(record.groups, checked),
        startedAt: record.startedAt ?? now,
        updatedAt: now,
      }
      await request(store.put(updated))
      return toChecklist(updated, null)
    })
  },

  async resetState(id) {
    await transaction(await openDB(), ['checklists'], 'readwrite', async (tx) => {
      const store = tx.objectStore('checklists')
      const record = await request<LocalChecklistRecord | undefined>(store.get(id))
      if (!record) notFound()
      await request(store.put({ ...record, checked: {}, startedAt: null, updatedAt: new Date().toISOString() }))
    })
  },

  async complete(id) {
    return transaction(await openDB(), ['checklists', 'runs'], 'readwrite', async (tx) => {
      const checklistStore = tx.objectStore('checklists')
      const record = await request<LocalChecklistRecord | undefined>(checklistStore.get(id))
      if (!record) notFound()

      const checked = sanitizeChecked(record.groups, record.checked ?? {})
      const total = countItems(record.groups)
      const packed = countPacked(record.groups, checked)
      const unchecked = collectUnchecked(record.groups, checked)
      const completedAt = new Date().toISOString()
      const run = {
        checklistId: record.id,
        checklistName: record.name,
        startedAt: record.startedAt ?? null,
        completedAt,
        total,
        packed,
        unchecked,
      }
      const runId = Number(await request(tx.objectStore('runs').add(run)))
      await request(checklistStore.put({
        ...record,
        checked: {},
        startedAt: null,
        updatedAt: completedAt,
      }))
      return toRun({ ...run, id: runId })
    })
  },

  async listRuns(id) {
    return transaction(await openDB(), ['runs'], 'readonly', async (tx) => {
      const runs = await request<LocalRunRecord[]>(tx.objectStore('runs').index('checklistId').getAll(id))
      return runs.sort((a, b) => b.id - a.id).map(toRun)
    })
  },

  async removeRun(_id, runId) {
    await transaction(await openDB(), ['runs'], 'readwrite', async (tx) => {
      const store = tx.objectStore('runs')
      const run = await request<LocalRunRecord | undefined>(store.get(runId))
      if (!run) notFound()
      await request(store.delete(runId))
    })
  },

  async exportAll() {
    const { checklists, runs } = await readAll()
    return new Blob([JSON.stringify({
      version: 1,
      exportedAt: new Date().toISOString(),
      checklists,
      runs,
    }, null, 2)], { type: 'application/json' })
  },

  async importAll(file: File): Promise<ImportResult> {
    let payload: { checklists?: unknown; runs?: unknown }
    try {
      payload = JSON.parse(await file.text()) as { checklists?: unknown; runs?: unknown }
    } catch {
      throw new ApiError('备份文件不是合法 JSON', 400, 'invalid_import')
    }
    if (!Array.isArray(payload.checklists) || !Array.isArray(payload.runs)) {
      throw new ApiError('备份格式不正确，缺少清单或历史数据', 400, 'invalid_import')
    }
    const checklists = payload.checklists as LocalChecklistRecord[]
    const runs = payload.runs as LocalRunRecord[]
    const valid = checklists.every((item) =>
      Number.isFinite(item?.id)
      && typeof item?.name === 'string'
      && Array.isArray(item?.groups)
      && item.groups.every((group) => group && typeof group.name === 'string' && Array.isArray(group.items)))
    if (!valid) throw new ApiError('备份里的清单数据格式不正确', 400, 'invalid_import')
    const runsValid = runs.every((run) =>
      Number.isFinite(run?.id)
      && Number.isFinite(run?.checklistId)
      && Array.isArray(run?.unchecked))
    if (!runsValid) throw new ApiError('备份里的历史记录格式不正确', 400, 'invalid_import')

    await transaction(await openDB(), ['checklists', 'runs'], 'readwrite', async (tx) => {
      const checklistStore = tx.objectStore('checklists')
      const runStore = tx.objectStore('runs')
      await request(checklistStore.clear())
      await request(runStore.clear())
      for (const item of checklists) await request(checklistStore.add(item))
      for (const run of runs) await request(runStore.add(run))
    })
    return { imported: checklists.length }
  },
}
