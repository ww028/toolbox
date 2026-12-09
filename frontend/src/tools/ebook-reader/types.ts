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
  /** 纯前端版的封面；服务器版通过 coverUrl 读取 */
  cover?: Blob
  /** 服务器版的封面地址 */
  coverUrl?: string
  cfi?: string
  /** 按章节估算的阅读进度 0-1 */
  percentage?: number
  lastReadAt?: number
  bookmarks?: Bookmark[]
  annotations?: Annotation[]
}

/** 可写回服务端/本地的可变字段 */
export type BookPatch = Partial<Omit<Book, 'id' | 'cover' | 'coverUrl'>>

export interface BookLibrary {
  listBooks(): Promise<Book[]>
  addBook(file: File): Promise<Book>
  bookFile(id: number): Promise<ArrayBuffer>
  detectBookLanguage(id: number): Promise<string>
  updateBook(id: number, patch: BookPatch): Promise<void>
  removeBook(id: number): Promise<void>
}
