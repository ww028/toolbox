import ePub from 'epubjs'
import { request, transaction } from '@/lib/repo/idb'

export interface Bookmark { id: string; cfi: string; percentage: number; createdAt: number }

export interface Book {
  id: number
  filename: string
  title: string
  author: string
  size: number
  addedAt: number
  cover?: Blob
  cfi?: string
  /** 按章节估算的阅读进度 0-1 */
  percentage?: number
  lastReadAt?: number
  bookmarks?: Bookmark[]
}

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

/** 从 EPUB 元数据里读标题、作者和封面；失败时回退文件名 */
async function inspect(buffer: ArrayBuffer, filename: string) {
  const fallback = filename.replace(/\.epub$/i, '')
  let book: ReturnType<typeof ePub> | undefined
  try {
    book = ePub(buffer)
    await book.ready
    const meta = await book.loaded.metadata
    const coverUrl = await book.coverUrl()
    let cover: Blob | undefined
    if (coverUrl) cover = await (await fetch(coverUrl)).blob()
    return {
      title: (meta?.title || fallback).trim() || fallback,
      author: (meta?.creator || '').trim(),
      cover,
    }
  } catch {
    return { title: fallback, author: '', cover: undefined }
  } finally {
    try { book?.destroy() } catch { /* already destroyed */ }
  }
}

export async function listBooks(): Promise<Book[]> {
  const all = await transaction(await openDB(), ['books'], 'readonly', async tx =>
    request<Book[]>(tx.objectStore('books').getAll()))
  return all.sort((a, b) => b.id - a.id)
}

export async function addBook(file: File): Promise<Book> {
  const buffer = await file.arrayBuffer()
  const meta = await inspect(buffer, file.name)
  const data: Omit<Book, 'id'> = {
    filename: file.name,
    title: meta.title,
    author: meta.author,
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

export async function bookFile(id: number): Promise<ArrayBuffer> {
  const buffer = await transaction(await openDB(), ['files'], 'readonly', async tx =>
    request<ArrayBuffer | undefined>(tx.objectStore('files').get(id)))
  if (!buffer) throw new Error('找不到电子书文件')
  return buffer
}

export async function updateBook(id: number, patch: Partial<Omit<Book, 'id'>>) {
  await transaction(await openDB(), ['books'], 'readwrite', async tx => {
    const store = tx.objectStore('books')
    const current = await request<Book | undefined>(store.get(id))
    if (!current) return
    await request(store.put({ ...current, ...patch }))
  })
}

export async function removeBook(id: number) {
  await transaction(await openDB(), ['books', 'files'], 'readwrite', async tx => {
    await request(tx.objectStore('books').delete(id))
    await request(tx.objectStore('files').delete(id))
  })
}
