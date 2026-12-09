import ePub from 'epubjs'

/** 从 EPUB 元数据里读标题、作者、语言和封面；失败时回退文件名 */
export async function inspectEbook(buffer: ArrayBuffer, filename: string) {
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

/** 只读取 dc:language；旧书补齐分类时使用 */
export async function readEpubLanguage(buffer: ArrayBuffer): Promise<string> {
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
