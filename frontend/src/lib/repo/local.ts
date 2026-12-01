/**
 * 纯前端形态：数据存在浏览器 IndexedDB，不依赖任何后端。
 * 字段与服务器版完全一致（含 revision），这样页面逻辑只有一份。
 */
import { ApiError } from '@/lib/api/client'
import { byteSize, extractTitle, isMarkdownFile, sha256Hex } from '@/lib/doc'
import type {
  DocumentRepository,
  FileDetail,
  FilePage,
  FileSummary,
  ImportResult,
  ListParams,
  UploadResult,
} from './types'

const DB_NAME = 'toolbox-local'
const DB_VERSION = 1
const DOC_STORE = 'docs'
const META_STORE = 'meta'
const MAX_UPLOAD_BYTES = 10 << 20
const TITLE_MAX = 200

interface DocRecord extends FileDetail {
  checksum: string
}

let dbPromise: Promise<IDBDatabase> | null = null

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new ApiError('当前环境不支持浏览器本地存储，请用静态服务器方式打开', 0, 'storage_unavailable'))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(DOC_STORE)) {
        const store = db.createObjectStore(DOC_STORE, { keyPath: 'id' })
        store.createIndex('checksum', 'checksum', { unique: true })
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'key' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () =>
      reject(new ApiError('浏览器本地存储不可用（file:// 打开时会被禁用）', 0, 'storage_unavailable'))
  })
  return dbPromise
}

function runTx<T>(storeName: string, mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode)
        const store = tx.objectStore(storeName)
        let result: T | undefined
        let settled = false
        const done = (value: T) => {
          if (settled) return
          settled = true
          resolve(value)
        }
        try {
          const request = fn(store)
          if (request) request.onsuccess = () => (result = request.result)
        } catch (err) {
          reject(err)
          return
        }
        tx.oncomplete = () => done(result as T)
        tx.onerror = () => reject(tx.error ?? new Error('本地存储写入失败'))
        tx.onabort = () => reject(tx.error ?? new Error('本地存储写入被中止'))
      }),
  )
}

async function readAll(): Promise<DocRecord[]> {
  return runTx<DocRecord[]>(DOC_STORE, 'readonly', (store) => store.getAll() as IDBRequest<DocRecord[]>)
}

async function readOne(id: number): Promise<DocRecord | undefined> {
  return runTx<DocRecord | undefined>(DOC_STORE, 'readonly', (store) => store.get(id) as IDBRequest<DocRecord | undefined>)
}

interface MetaRecord {
  key: string
  value: number
}

async function nextId(): Promise<number> {
  const meta = await runTx<MetaRecord | undefined>(META_STORE, 'readonly', (store) =>
    store.get('seq') as IDBRequest<MetaRecord | undefined>,
  ).catch(() => undefined)
  const next = (meta?.value ?? 0) + 1
  await runTx(META_STORE, 'readwrite', (store) => {
    store.put({ key: 'seq', value: next })
  })
  return next
}

function toSummary(record: DocRecord): FileSummary {
  const { content: _content, checksum: _checksum, ...summary } = record
  return summary
}

function conflictError(): ApiError {
  return new ApiError('文件已被修改，请刷新后重试', 409, 'revision_conflict')
}

export const localRepository: DocumentRepository = {
  async listFiles(params: ListParams = {}): Promise<FilePage> {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const query = (params.q ?? '').trim().toLowerCase()
    let records = await readAll()
    if (query) {
      records = records.filter(
        (record) => record.title.toLowerCase().includes(query) || record.filename.toLowerCase().includes(query),
      )
    }
    records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id)
    const start = (page - 1) * pageSize
    return {
      items: records.slice(start, start + pageSize).map(toSummary),
      total: records.length,
      page,
      pageSize,
    }
  },

  async getFile(id: number): Promise<FileDetail> {
    const record = await readOne(id)
    if (!record) throw new ApiError('文件不存在', 404, 'not_found')
    const { checksum: _checksum, ...detail } = record
    return detail
  },

  async uploadFiles(files: File[]): Promise<UploadResult> {
    const result: UploadResult = { items: [], duplicated: [], failures: [] }
    const existing = await readAll()
    const checksums = new Set(existing.map((record) => record.checksum))

    for (const file of files) {
      const failure = (code: string, message: string) => result.failures.push({ filename: file.name, code, message })
      if (!isMarkdownFile(file.name)) {
        failure('unsupported_type', '只支持 .md / .markdown / .mdown / .txt')
        continue
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        failure('too_large', '单文件超过 10MB')
        continue
      }
      const bytes = await file.arrayBuffer()
      const checksum = await sha256Hex(bytes)
      if (checksums.has(checksum)) {
        result.duplicated.push({
          id: 0,
          title: extractTitle(new TextDecoder().decode(bytes), file.name),
          filename: file.name,
          size: file.size,
          revision: 0,
          createdAt: '',
          updatedAt: '',
        })
        continue
      }
      const content = new TextDecoder().decode(bytes)
      const now = new Date().toISOString()
      const record: DocRecord = {
        id: await nextId(),
        title: extractTitle(content, file.name),
        filename: file.name,
        size: file.size,
        revision: 0,
        createdAt: now,
        updatedAt: now,
        content,
        checksum,
      }
      await runTx(DOC_STORE, 'readwrite', (store) => {
        store.add(record)
      })
      checksums.add(checksum)
      result.items.push(toSummary(record))
    }
    return result
  },

  async renameFile(id: number, title: string): Promise<FileSummary> {
    const trimmed = title.trim()
    if (!trimmed || trimmed.length > TITLE_MAX) {
      throw new ApiError('标题长度需在 1–200 字之间', 400, 'invalid_title')
    }
    const record = await readOne(id)
    if (!record) throw new ApiError('文件不存在', 404, 'not_found')
    const updated: DocRecord = { ...record, title: trimmed, updatedAt: new Date().toISOString() }
    await runTx(DOC_STORE, 'readwrite', (store) => {
      store.put(updated)
    })
    return toSummary(updated)
  },

  async saveContent(id: number, content: string, baseRevision: number): Promise<FileDetail> {
    const record = await readOne(id)
    if (!record) throw new ApiError('文件不存在', 404, 'not_found')
    if (record.revision !== baseRevision) throw conflictError()
    const updated: DocRecord = {
      ...record,
      title: extractTitle(content, record.filename),
      content,
      size: byteSize(content),
      revision: record.revision + 1,
      updatedAt: new Date().toISOString(),
    }
    await runTx(DOC_STORE, 'readwrite', (store) => {
      store.put(updated)
    })
    const { checksum: _checksum, ...detail } = updated
    return detail
  },

  async deleteFile(id: number): Promise<void> {
    await runTx(DOC_STORE, 'readwrite', (store) => {
      store.delete(id)
    })
  },

  async downloadFile(id: number, filename: string): Promise<void> {
    const record = await readOne(id)
    if (!record) throw new ApiError('文件不存在', 404, 'not_found')
    const blob = new Blob([record.content], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename || `${record.title}.md`
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  },

  async exportAll(): Promise<Blob> {
    const records = await readAll()
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      documents: records.map((record) => ({
        title: record.title,
        filename: record.filename,
        content: record.content,
        checksum: record.checksum,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      })),
    }
    return new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  },

  async importAll(file: File): Promise<ImportResult> {
    const parsed = JSON.parse(await file.text()) as {
      documents?: { title?: string; filename?: string; content?: string; checksum?: string; createdAt?: string; updatedAt?: string }[]
    }
    const documents = parsed.documents ?? []
    if (!Array.isArray(documents)) throw new ApiError('备份文件格式不正确', 400, 'invalid_backup')
    const existing = await readAll()
    const checksums = new Set(existing.map((record) => record.checksum))
    let imported = 0
    let skipped = 0
    for (const doc of documents) {
      if (typeof doc.content !== 'string' || !doc.content.trim()) {
        skipped += 1
        continue
      }
      const bytes = new TextEncoder().encode(doc.content).buffer as ArrayBuffer
      const checksum = doc.checksum || (await sha256Hex(bytes))
      if (checksums.has(checksum)) {
        skipped += 1
        continue
      }
      const now = new Date().toISOString()
      const filename = doc.filename?.trim() || 'imported.md'
      const record: DocRecord = {
        id: await nextId(),
        title: (doc.title?.trim() || extractTitle(doc.content, filename)).slice(0, TITLE_MAX),
        filename,
        size: byteSize(doc.content),
        revision: 0,
        createdAt: doc.createdAt || now,
        updatedAt: doc.updatedAt || now,
        content: doc.content,
        checksum,
      }
      await runTx(DOC_STORE, 'readwrite', (store) => {
        store.add(record)
      })
      checksums.add(checksum)
      imported += 1
    }
    return { imported, skipped }
  },
}

