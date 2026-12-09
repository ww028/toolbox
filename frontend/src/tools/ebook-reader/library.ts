import { isLocalMode } from '@/lib/repo'
import { localBookLibrary } from './library-local'
import { serverBookLibrary, subscribeSaveError as subscribeServerSaveError } from './library-server'
import type { Book, BookPatch } from './types'

export type { Annotation, AnnotationColor, Book, BookLibrary, Bookmark, BookPatch, BookSource } from './types'

/**
 * 本地优先，和 WPS 一样：
 * - 导入、阅读、进度永远先落当前浏览器，本地随时可用；
 * - 服务器版只是额外合并账号里的书，是否上传由用户点「上传到服务器」决定。
 */
let shelfWarning: string | null = null

export async function listBooks(): Promise<Book[]> {
  const local = await localBookLibrary.listBooks()
  if (isLocalMode) {
    shelfWarning = null
    return local
  }
  try {
    const remote = await serverBookLibrary.listBooks()
    shelfWarning = null
    return [...remote, ...local]
  } catch (error) {
    // 云端不可用不影响本地阅读，只提示这一次书架少了远端数据
    shelfWarning = `无法读取云端书架，当前只显示本地书籍：${error instanceof Error ? error.message : '请稍后重试'}`
    return local
  }
}

/** 读取书架后的提示；云端不可用时让用户知道当前只看到本地书 */
export const takeShelfWarning = (): string | null => shelfWarning

export const addBook = (file: File): Promise<Book> => localBookLibrary.addBook(file)

export async function uploadBook(book: Book): Promise<Book> {
  if (isLocalMode) throw new Error('纯前端版不支持上传到服务器')
  return serverBookLibrary.uploadBook(book)
}

export const bookFile = (book: Book): Promise<ArrayBuffer> =>
  book.source === 'local' ? localBookLibrary.bookFile(book.id) : serverBookLibrary.bookFile(book.id)

export const detectBookLanguage = (book: Book): Promise<string> =>
  book.source === 'local' ? localBookLibrary.detectBookLanguage(book.id) : serverBookLibrary.detectBookLanguage(book.id)

export const updateBook = (book: Book, patch: BookPatch): Promise<void> =>
  book.source === 'local' ? localBookLibrary.updateBook(book.id, patch) : serverBookLibrary.updateBook(book.id, patch)

export const removeBook = (book: Book): Promise<void> =>
  book.source === 'local' ? localBookLibrary.removeBook(book.id) : serverBookLibrary.removeBook(book.id)

/** 服务器版阅读状态写回失败的通知；纯前端版不会失败，返回空订阅 */
export const subscribeSaveError = (handler: (message: string) => void): (() => void) =>
  isLocalMode ? () => {} : subscribeServerSaveError(handler)
