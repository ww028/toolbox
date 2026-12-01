/**
 * 与后端对齐的纯函数：标题提取、checksum。
 * 服务器版走 Go 实现，本地版必须在浏览器里算出同样的结果，
 * 否则两种形态的标题、去重行为会漂移。
 */

const TITLE_MAX = 200
const MARKDOWN_EXT = /\.(md|markdown|mdown|txt)$/i

/** 取正文第一个 H1 作为标题；没有 H1 时退回文件名（去扩展名） */
export function extractTitle(content: string, filename: string): string {
  for (const line of content.split(/\r?\n/)) {
    const matched = /^#\s+(.+?)\s*#*\s*$/.exec(line)
    if (matched) {
      const title = matched[1].trim()
      if (title) return title.slice(0, TITLE_MAX)
    }
  }
  const fallback = filename.replace(MARKDOWN_EXT, '').trim()
  return (fallback || filename).slice(0, TITLE_MAX)
}

/** 与后端一致：对文件原始字节做 SHA-256，十六进制小写 */
export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

/** 文件名是否属于可读的 Markdown 类型 */
export function isMarkdownFile(filename: string): boolean {
  return MARKDOWN_EXT.test(filename)
}

export function byteSize(text: string): number {
  return new TextEncoder().encode(text).byteLength
}
