import ePub from 'epubjs'
import { request, transaction } from '@/lib/repo/idb'
import { clearBookCache } from './ai/cache'
import type { AiProfile } from './ai/prompt'

export interface Bookmark { id: string; cfi: string; percentage: number; createdAt: number }

export type AnnotationColor = 'yellow' | 'green' | 'blue'

export interface Annotation {
  id: string
  /** 选区的 CFI Range */
  cfi: string
  /** 选中文字，列表展示用（存储时截断） */
  text: string
  color: AnnotationColor
  /** 批注内容 */
  note?: string
  /** 标记时的阅读进度 0-1 */
  percentage?: number
  createdAt: number
}

export interface Book {
  id: number
  filename: string
  title: string
  author: string
  /** EPUB 的 dc:language，用于推断默认的 AI 阅读模式 */
  language?: string
  /** 用户为本书选过的 AI 阅读模式；未设置时按语言自动推断 */
  aiProfile?: AiProfile
  size: number
  addedAt: number
  cover?: Blob
  cfi?: string
  /** 按章节估算的阅读进度 0-1 */
  percentage?: number
  lastReadAt?: number
  bookmarks?: Bookmark[]
  annotations?: Annotation[]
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
    // 小体积 EPUB 的 opened 可能晚于 ready 完成；等它结束再销毁，避免 epub.js 内部 resources 未初始化
    await book.opened
    const meta = await book.loaded.metadata
    const coverUrl = await book.coverUrl()
    let cover: Blob | undefined
    if (coverUrl) cover = await (await fetch(coverUrl)).blob()
    return {
      title: (meta?.title || fallback).trim() || fallback,
      author: (meta?.creator || '').trim(),
      language: (meta?.language || '').trim(),
      cover,
    }
  } catch {
    return { title: fallback, author: '', language: '', cover: undefined }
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

export async function bookFile(id: number): Promise<ArrayBuffer> {
  const buffer = await transaction(await openDB(), ['files'], 'readonly', async tx =>
    request<ArrayBuffer | undefined>(tx.objectStore('files').get(id)))
  if (!buffer) throw new Error('找不到电子书文件')
  return buffer
}

/** 读取 EPUB 的 dc:language；旧书补齐分类时使用 */
export async function detectBookLanguage(id: number): Promise<string> {
  const buffer = await bookFile(id)
  let book: ReturnType<typeof ePub> | undefined
  try {
    book = ePub(buffer)
    await book.ready
    await book.opened
    const meta = await book.loaded.metadata
    return (meta?.language || '').trim()
  } catch {
    return ''
  } finally {
    try { book?.destroy() } catch { /* already destroyed */ }
  }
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
  // 删书后清掉该书 AI 译文，重新导入不会串到旧结果
  await clearBookCache(id)
  // 全书页码缓存与按章节标题生成的兜底目录，按书 id 清理
  try {
    const prefixes = [`toolbox-ebook-locations:v1:${id}:`, `toolbox-ebook-toc:v1:${id}:`]
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index)
      if (key && prefixes.some(prefix => key.startsWith(prefix))) localStorage.removeItem(key)
    }
  } catch { /* 隐私模式等场景忽略 */ }
}
