import { isLocalMode } from '@/lib/repo'
import { localBookLibrary } from './library-local'
import { ebookMigrationWarning, serverBookLibrary, subscribeSaveError as subscribeServerSaveError } from './library-server'
import type { Book, BookPatch } from './types'

export type { Annotation, AnnotationColor, Book, BookLibrary, Bookmark, BookPatch } from './types'

/** 服务器版把书、封面与阅读状态存到登录账号；纯前端版存当前浏览器 */
const library = isLocalMode ? localBookLibrary : serverBookLibrary

export const listBooks = (): Promise<Book[]> => library.listBooks()
export const addBook = (file: File): Promise<Book> => library.addBook(file)
export const bookFile = (id: number): Promise<ArrayBuffer> => library.bookFile(id)
export const detectBookLanguage = (id: number): Promise<string> => library.detectBookLanguage(id)
export const updateBook = (id: number, patch: BookPatch): Promise<void> => library.updateBook(id, patch)
export const removeBook = (id: number): Promise<void> => library.removeBook(id)
/** 本地旧书迁移失败的提示；没有失败或纯前端版时返回 null */
export const takeMigrationWarning = (): string | null => isLocalMode ? null : ebookMigrationWarning()
/** 服务器版阅读状态写回失败的通知；纯前端版不会失败，返回空订阅 */
export const subscribeSaveError = (handler: (message: string) => void): (() => void) =>
  isLocalMode ? () => {} : subscribeServerSaveError(handler)
