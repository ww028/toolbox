import { BASE, parseError } from '@/lib/api/client'
import { inspectEbook, readEpubLanguage } from './epub-meta'
import { clearLocalBookArtifacts } from './cache-cleanup'
import { localBookLibrary } from './library-local'
import type { Annotation, Book, BookLibrary, Bookmark, BookPatch } from './types'

interface ServerBook {
  id: number
  filename: string
  title: string
  author: string
  language?: string
  aiProfile?: string
  size: number
  hasCover?: boolean
  cfi?: string
  percentage?: number
  lastReadAt?: number
  addedAt: number
  bookmarks?: Bookmark[]
  annotations?: Annotation[]
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${BASE}${path}`, init)
  } catch {
    throw new Error('无法连接服务器，请检查网络后重试')
  }
  if (!res.ok) throw await parseError(res)
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

function toBook(item: ServerBook): Book {
  return {
    id: item.id,
    filename: item.filename,
    title: item.title,
    author: item.author,
    language: item.language || undefined,
    aiProfile: (item.aiProfile || undefined) as Book['aiProfile'],
    size: item.size,
    addedAt: item.addedAt,
    coverUrl: item.hasCover ? `${BASE}/ebooks/${item.id}/cover` : undefined,
    cfi: item.cfi || undefined,
    percentage: item.percentage ?? 0,
    lastReadAt: item.lastReadAt,
    bookmarks: item.bookmarks,
    annotations: item.annotations,
  }
}

function writablePatch(patch: BookPatch): BookPatch {
  const allowed: (keyof BookPatch)[] = [
    'title', 'author', 'language', 'aiProfile', 'cfi',
    'percentage', 'lastReadAt', 'bookmarks', 'annotations',
  ]
  const body: BookPatch = {}
  for (const key of allowed) {
    if (patch[key] !== undefined) (body as Record<string, unknown>)[key] = patch[key]
  }
  return body
}

async function patchBook(id: number, patch: BookPatch) {
  const body = writablePatch(patch)
  if (!Object.keys(body).length) return
  await request(`/ebooks/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

// 同一本书的连续更新合并成一次写请求；队列串行，避免进度与书签互相覆盖
const pending = new Map<number, BookPatch>()
let queue: Promise<void> = Promise.resolve()

type SaveErrorHandler = (message: string) => void
let saveErrorHandler: SaveErrorHandler | null = null

/** 阅读状态写回失败时通知页面展示，而不是只在控制台里报错 */
export function subscribeSaveError(handler: SaveErrorHandler): () => void {
  saveErrorHandler = handler
  return () => { if (saveErrorHandler === handler) saveErrorHandler = null }
}

function updateBook(id: number, patch: BookPatch): Promise<void> {
  pending.set(id, { ...(pending.get(id) ?? {}), ...patch })
  queue = queue.then(async () => {
    const merged = pending.get(id)
    if (!merged) return
    pending.delete(id)
    await patchBook(id, merged)
  }).catch(error => {
    console.warn('[ebook] 保存阅读状态失败', error)
    const detail = error instanceof Error ? error.message : '请稍后重试'
    saveErrorHandler?.(`阅读状态保存失败：${detail}`)
  })
  return queue
}

async function upload(file: File, meta: Partial<Book>): Promise<{ book: Book; created: boolean }> {
  const form = new FormData()
  form.append('file', file, file.name)
  if (meta.cover) form.append('cover', meta.cover, 'cover')
  form.append('metadata', JSON.stringify({
    title: meta.title ?? '',
    author: meta.author ?? '',
    language: meta.language ?? '',
    aiProfile: meta.aiProfile ?? '',
    cfi: meta.cfi ?? '',
    percentage: meta.percentage ?? 0,
    lastReadAt: meta.lastReadAt,
    bookmarks: meta.bookmarks,
    annotations: meta.annotations,
  }))
  // 不设置 Content-Type，交给浏览器补 multipart boundary
  const res = await request<{ item: ServerBook; created: boolean }>('/ebooks', { method: 'POST', body: form })
  return { book: toBook(res.item), created: res.created }
}

function progressPatch(book: Book): BookPatch {
  return {
    title: book.title,
    author: book.author,
    language: book.language,
    aiProfile: book.aiProfile,
    cfi: book.cfi,
    percentage: book.percentage,
    lastReadAt: book.lastReadAt,
    bookmarks: book.bookmarks,
    annotations: book.annotations,
  }
}

/**
 * 旧版本把书存在浏览器里。服务器版首次读取书架时逐本上传，
 * 成功后删掉本地副本；失败的书留在本地，下次加载重试。
 */
let migrated: Promise<void> | undefined
let migrationFailures = 0

function migrateLocalBooks(): Promise<void> {
  if (!migrated) migrated = runMigration()
  return migrated
}

async function runMigration() {
  migrationFailures = 0
  let locals: Book[]
  try {
    locals = await localBookLibrary.listBooks()
  } catch {
    return
  }
  for (const local of locals) {
    try {
      const buffer = await localBookLibrary.bookFile(local.id)
      const file = new File([buffer], local.filename, { type: 'application/epub+zip' })
      const { book, created } = await upload(file, local)
      // 同名内容已在服务端时上传会去重，这里再把本地进度/书签补到已有记录上
      if (!created) await patchBook(book.id, progressPatch(local))
      await localBookLibrary.removeBook(local.id)
    } catch (error) {
      migrationFailures += 1
      console.warn('[ebook] 本地书籍迁移失败，下次加载重试', local.title, error)
    }
  }
}

/** 服务器版书架读取后调用：告诉用户旧本地书是否有迁移失败，避免书“看起来消失了” */
export function ebookMigrationWarning(): string | null {
  if (!migrationFailures) return null
  return `有 ${migrationFailures} 本本地书籍未能迁移到服务器，已保留在浏览器本地，刷新页面可重试。`
}

async function listBooks(): Promise<Book[]> {
  await migrateLocalBooks()
  const items: ServerBook[] = []
  for (let page = 1; ; page += 1) {
    const data = await request<{ items: ServerBook[]; total: number; pageSize: number }>(
      `/ebooks?${new URLSearchParams({ page: String(page), pageSize: '100' })}`,
    )
    items.push(...data.items)
    if (data.items.length === 0 || items.length >= data.total) break
  }
  return items.map(toBook)
}

async function addBook(file: File): Promise<Book> {
  const buffer = await file.arrayBuffer()
  const meta = await inspectEbook(buffer, file.name)
  const normalized = new File([buffer], file.name, { type: 'application/epub+zip' })
  const { book } = await upload(normalized, {
    title: meta.title,
    author: meta.author,
    language: meta.language || undefined,
    cover: meta.cover,
  })
  return book
}

async function bookFile(id: number): Promise<ArrayBuffer> {
  let res: Response
  try {
    res = await fetch(`${BASE}/ebooks/${id}/raw`)
  } catch {
    throw new Error('无法连接服务器，请检查网络后重试')
  }
  if (!res.ok) throw await parseError(res)
  return res.arrayBuffer()
}

async function detectBookLanguage(id: number): Promise<string> {
  return readEpubLanguage(await bookFile(id))
}

async function removeBook(id: number) {
  pending.delete(id)
  await request(`/ebooks/${id}`, { method: 'DELETE' })
  await clearLocalBookArtifacts(id)
}

export const serverBookLibrary: BookLibrary = {
  listBooks,
  addBook,
  bookFile,
  detectBookLanguage,
  updateBook,
  removeBook,
}
