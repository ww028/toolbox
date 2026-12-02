import { ApiError } from '@/lib/api/client'
import { contentChecksum } from '@/lib/doc'
import type { FileDetail } from './types'
import { request, transaction } from './idb'

export interface DocRecord extends FileDetail {
  checksum: string
}

const DOCS = 'docs'
const META = 'meta'
const REPAIRED = 'content-checksums-v2'
let connection: Promise<IDBDatabase> | undefined

async function repairChecksums(db: IDBDatabase) {
  const records = await transaction(db, [DOCS, META], 'readonly', async (tx) => {
    if (await request(tx.objectStore(META).get(REPAIRED))) return []
    return await request<DocRecord[]>(tx.objectStore(DOCS).getAll())
  })
  const changed: DocRecord[] = []
  for (const record of records) {
    const checksum = await contentChecksum(record.content)
    if (checksum !== record.checksum) changed.push({ ...record, checksum })
  }
  // A concurrent tab may have completed the repair and started editing since our snapshot.
  await transaction(db, [DOCS, META], 'readwrite', async (tx) => {
    const meta = tx.objectStore(META)
    if (await request(meta.get(REPAIRED))) return
    for (const record of changed) await request(tx.objectStore(DOCS).put(record))
    await request(meta.put({ key: REPAIRED, value: true }))
  })
}

function openDB(): Promise<IDBDatabase> {
  if (connection) return connection
  connection = (async () => {
    if (typeof indexedDB === 'undefined') throw new ApiError('浏览器本地存储不可用', 0, 'storage_unavailable')
    const opening = indexedDB.open('toolbox-local', 2)
    opening.onupgradeneeded = () => {
      const db = opening.result
      const docs = db.objectStoreNames.contains(DOCS)
        ? opening.transaction!.objectStore(DOCS) : db.createObjectStore(DOCS, { keyPath: 'id' })
      // Legacy records can already have identical content. Keep all IDs and enforce
      // uniqueness for new writes using the index inside the write transaction.
      if (docs.indexNames.contains('checksum')) docs.deleteIndex('checksum')
      docs.createIndex('checksum', 'checksum')
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'key' })
    }
    const db = await request(opening)
    db.onversionchange = () => { db.close(); connection = undefined }
    try { await repairChecksums(db) } catch (error) { db.close(); throw error }
    return db
  })().catch((error) => { connection = undefined; throw error })
  return connection
}

export async function readAll(): Promise<DocRecord[]> {
  return transaction(await openDB(), [DOCS], 'readonly', (tx) => request(tx.objectStore(DOCS).getAll()))
}

export async function readOne(id: number): Promise<DocRecord | undefined> {
  return transaction(await openDB(), [DOCS], 'readonly', (tx) => request(tx.objectStore(DOCS).get(id)))
}

export async function insertDocument(doc: Omit<DocRecord, 'id'>) {
  return transaction(await openDB(), [DOCS, META], 'readwrite', async (tx) => {
    const docs = tx.objectStore(DOCS)
    const existing: DocRecord | undefined = await request(docs.index('checksum').get(doc.checksum))
    if (existing) return { record: existing, created: false }
    const meta = tx.objectStore(META)
    const seq = await request(meta.get('seq'))
    const record = { ...doc, id: (seq?.value ?? 0) + 1 }
    await request(docs.add(record))
    await request(meta.put({ key: 'seq', value: record.id }))
    return { record, created: true }
  })
}

export async function updateDocument(id: number, change: (record: DocRecord) => DocRecord) {
  return transaction(await openDB(), [DOCS], 'readwrite', async (tx) => {
    const docs = tx.objectStore(DOCS)
    const current: DocRecord | undefined = await request(docs.get(id))
    if (!current) throw new ApiError('文件不存在', 404, 'not_found')
    const updated = change(current)
    if (updated.checksum !== current.checksum && await request(docs.index('checksum').getKey(updated.checksum)) !== undefined) {
      throw new ApiError('修改后的内容与另一篇文档重复', 409, 'checksum_conflict')
    }
    await request(docs.put(updated))
    return updated
  })
}

export async function removeDocument(id: number) {
  await transaction(await openDB(), [DOCS], 'readwrite', (tx) => request(tx.objectStore(DOCS).delete(id)))
}
