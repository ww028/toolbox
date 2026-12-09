import { request, transaction } from '@/lib/repo/idb'

const DB_NAME = 'toolbox-ebook-ai'
/** v2：从整页缓存改为句/段级单元缓存；升级时清掉 v1 的页级记录 */
const DB_VERSION = 2
const STORE = 'units'
const MAX_PER_BOOK = 2000

export interface UnitSentenceRecord {
  text: string
  translation: string
}

export interface UnitRecord {
  key: string
  bookId: number
  chapterHref: string
  unitIndex: string
  unitText: string
  translation: string
  note: string
  /** 句级译文；跨页复用时按当前页重新计算每句来源 */
  sentences?: UnitSentenceRecord[]
  finishReason: string
  model: string
  /** 阅读模式（noun: wenyan / translate），排查缓存来源用 */
  profile?: string
  promptVersion: string
  createdAt: number
}

let dbPromise: Promise<IDBDatabase | null> | undefined

function openDB(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise<IDBDatabase | null>(resolve => {
    if (typeof indexedDB === 'undefined') { resolve(null); return }
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const database = req.result
      if (database.objectStoreNames.contains('translations')) database.deleteObjectStore('translations')
      if (!database.objectStoreNames.contains(STORE)) {
        const store = database.createObjectStore(STORE, { keyPath: 'key' })
        store.createIndex('by_book', 'bookId')
        store.createIndex('by_book_created', ['bookId', 'createdAt'])
      }
    }
    req.onerror = () => {
      console.warn('[ebook-ai] 缓存数据库不可用', req.error)
      resolve(null)
    }
    req.onsuccess = () => {
      const database = req.result
      database.onversionchange = () => { database.close(); dbPromise = undefined }
      resolve(database)
    }
  })
  return dbPromise
}

/** 稳定序列化后做 SHA-256；无可靠摘要时返回 null，调用方跳过持久缓存 */
export async function translationKey(parts: string[]): Promise<string | null> {
  try {
    const data = new TextEncoder().encode(JSON.stringify(parts))
    const digest = await crypto.subtle.digest('SHA-256', data)
    return Array.from(new Uint8Array(digest)).map(value => value.toString(16).padStart(2, '0')).join('')
  } catch {
    return null
  }
}

export async function getUnit(key: string): Promise<UnitRecord | null> {
  try {
    const database = await openDB()
    if (!database) return null
    const record = await transaction(database, [STORE], 'readonly', async tx =>
      request<UnitRecord | undefined>(tx.objectStore(STORE).get(key)))
    return record ?? null
  } catch (error) {
    console.warn('[ebook-ai] 读取单元缓存失败', error)
    return null
  }
}

export async function getUnits(keys: string[]): Promise<Map<string, UnitRecord>> {
  const result = new Map<string, UnitRecord>()
  if (!keys.length) return result
  try {
    const database = await openDB()
    if (!database) return result
    await transaction(database, [STORE], 'readonly', async tx => {
      const store = tx.objectStore(STORE)
      const records = await Promise.all(keys.map(key => request<UnitRecord | undefined>(store.get(key))))
      records.forEach(record => { if (record) result.set(record.key, record) })
    })
  } catch (error) {
    console.warn('[ebook-ai] 批量读取单元缓存失败', error)
  }
  return result
}

async function pruneBook(database: IDBDatabase, bookId: number) {
  await transaction(database, [STORE], 'readwrite', async tx => {
    const index = tx.objectStore(STORE).index('by_book_created')
    const bound = IDBKeyRange.bound([bookId, 0], [bookId, Number.MAX_SAFE_INTEGER])
    const count = await request<number>(index.count(bound))
    if (count <= MAX_PER_BOOK) return
    let toDelete = count - MAX_PER_BOOK
    await new Promise<void>((resolve, reject) => {
      const cursorReq = index.openCursor(bound)
      cursorReq.onerror = () => reject(cursorReq.error)
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result
        if (!cursor || toDelete <= 0) { resolve(); return }
        cursor.delete()
        toDelete -= 1
        cursor.continue()
      }
    })
  })
}

export async function putUnit(record: UnitRecord): Promise<void> {
  try {
    const database = await openDB()
    if (!database) return
    await transaction(database, [STORE], 'readwrite', async tx => {
      await request(tx.objectStore(STORE).put(record))
    })
    await pruneBook(database, record.bookId)
  } catch (error) {
    console.warn('[ebook-ai] 写入单元缓存失败', error)
  }
}

export async function clearBookCache(bookId: number): Promise<void> {
  try {
    const database = await openDB()
    if (!database) return
    await transaction(database, [STORE], 'readwrite', async tx => {
      const store = tx.objectStore(STORE)
      const index = store.index('by_book')
      await new Promise<void>((resolve, reject) => {
        const cursorReq = index.openKeyCursor(IDBKeyRange.only(bookId))
        cursorReq.onerror = () => reject(cursorReq.error)
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result
          if (!cursor) { resolve(); return }
          store.delete(cursor.primaryKey)
          cursor.continue()
        }
      })
    })
  } catch (error) {
    console.warn('[ebook-ai] 清理本书单元缓存失败', error)
  }
}

export async function clearAllTranslations(): Promise<void> {
  try {
    const database = await openDB()
    if (!database) return
    await transaction(database, [STORE], 'readwrite', async tx => {
      await request(tx.objectStore(STORE).clear())
    })
  } catch (error) {
    console.warn('[ebook-ai] 清理全部单元缓存失败', error)
  }
}
