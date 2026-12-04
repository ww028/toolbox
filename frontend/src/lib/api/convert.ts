/** Office 转换：只走服务器版，文件由后端转交给本机 Worker。 */
import { BASE } from './client'

export type ConvertTarget = 'pdf' | 'docx'

export interface ConvertResult {
  blob: Blob
  filename: string
  /** PDF → Word 走文本回退时为 true */
  fallback: boolean
}

function defaultName(name: string, target: ConvertTarget): string {
  const base = name.replace(/\.[^.]+$/, '') || 'converted'
  return `${base}.${target}`
}

function parseFilename(disposition: string): string | null {
  const utf8 = disposition.match(/filename\*=UTF-8''([^;]+)/i)
  if (utf8) {
    try {
      return decodeURIComponent(utf8[1])
    } catch {
      // 继续尝试 ASCII 文件名
    }
  }
  const ascii = disposition.match(/filename="?([^";]+)"?/i)
  return ascii?.[1] ?? null
}

export function convertFile(
  file: File,
  target: ConvertTarget,
  onProgress?: (percent: number) => void,
): Promise<ConvertResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${BASE}/convert`)
    xhr.withCredentials = true
    xhr.responseType = 'blob'

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded / event.total) * 100))
      }
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        const filename = parseFilename(xhr.getResponseHeader('Content-Disposition') ?? '') ?? defaultName(file.name, target)
        resolve({
          blob: xhr.response as Blob,
          filename,
          fallback: xhr.getResponseHeader('X-Convert-Fallback') === 'text',
        })
        return
      }
      const blob = xhr.response as Blob | null
      if (!blob) {
        reject(new Error(`转换失败（${xhr.status}）`))
        return
      }
      void blob
        .text()
        .then((text) => {
          try {
            const body = JSON.parse(text) as { error?: { message?: string } }
            reject(new Error(body.error?.message ?? `转换失败（${xhr.status}）`))
          } catch {
            reject(new Error(`转换失败（${xhr.status}）`))
          }
        })
        .catch(() => reject(new Error(`转换失败（${xhr.status}）`)))
    }
    xhr.onerror = () => reject(new Error('网络异常，转换失败'))

    const form = new FormData()
    form.append('file', file, file.name)
    form.append('target', target)
    xhr.send(form)
  })
}
