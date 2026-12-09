import { request, transaction } from '@/lib/repo/idb'
import { inspectEbook, readEpubLanguage } from './epub-meta'
import { clearLocalBookArtifacts } from './cache-cleanup'
import type { Book, BookLibrary } from './types'

const DB_NAME = 'toolbox-ebooks'
let db: Promise<IDBDatabase> | undefined

function openDB() {
  if (db) return db
  db = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const database = req.result
      if (!database.objectStoreNames.contains('books')) database.createObjectStore('books', { keyPath: 'id', autoIncrement: true })
      if (!database.objectStoreNames.contains('files')) database.createObjectStore('files')
    }
    req.onerror = () => reject(req.error ?? new Error('浏览器本地存储不可用'))
    req.onsuccess = () => {
      const database = req.result
      database.onversionchange = () => { database.close(); db = undefined }
      resolve(database)
    }
  }).catch(e => { db = undefined; throw e })
  return db
}

async function listBooks(): Promise<Book[]> {
  const all = await transaction(await openDB(), ['books'], 'readonly', async tx =>
    request<Book[]>(tx.objectStore('books').getAll()))
  return all.sort((a, b) => b.id - a.id)
}

async function addBook(file: File): Promise<Book> {
  const buffer = await file.arrayBuffer()
  const meta = await inspectEbook(buffer, file.name)
  const data: Omit<Book, 'id'> = {
    filename: file.name,
    title: meta.title,
    author: meta.author,
    language: meta.language || undefined,
    size: file.size,
    addedAt: Date.now(),
    cover: meta.cover,
  }
  return transaction(await openDB(), ['books', 'files'], 'readwrite', async tx => {
    const id = Number(await request(tx.objectStore('books').add(data)))
    await request(tx.objectStore('files').add(buffer, id))
    return { ...data, id }
  })
}

async function bookFile(id: number): Promise<ArrayBuffer> {
  const buffer = await transaction(await openDB(), ['files'], 'readonly', async tx =>
    request<ArrayBuffer | undefined>(tx.objectStore('files').get(id)))
  if (!buffer) throw new Error('找不到电子书文件')
  return buffer
}

async function detectBookLanguage(id: number): Promise<string> {
  return readEpubLanguage(await bookFile(id))
}

async function updateBook(id: number, patch: Partial<Omit<Book, 'id'>>) {
  await transaction(await openDB(), ['books'], 'readwrite', async tx => {
    const store = tx.objectStore('books')
    const current = await request<Book | undefined>(store.get(id))
    if (!current) return
    await request(store.put({ ...current, ...patch }))
  })
}

async function removeBook(id: number) {
  await transaction(await openDB(), ['books', 'files'], 'readwrite', async tx => {
    await request(tx.objectStore('books').delete(id))
    await request(tx.objectStore('files').delete(id))
  })
  // 删书后清掉该书 AI 译文、页码与兜底目录，重新导入不会串到旧结果
  await clearLocalBookArtifacts(id)
}

export const localBookLibrary: BookLibrary = {
  listBooks,
  addBook,
  bookFile,
  detectBookLanguage,
  updateBook,
  removeBook,
}
