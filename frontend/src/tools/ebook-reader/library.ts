import { isLocalMode } from '@/lib/repo'
import { localBookLibrary } from './library-local'
import { serverBookLibrary } from './library-server'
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
