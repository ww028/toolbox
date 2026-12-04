/** 文件中转站：登录后管理上传，公开页与下载只凭链接 token。 */
import { BASE, parseError } from './client'

export type TransferExpiry = '1h' | '1d' | '7d'

export interface TransferItem {
  id: number
  token: string
  filename: string
  mime: string
  size: number
  createdAt: string
  expiresAt: string
  path: string
  downloadPath: string
}

export interface TransferMeta {
  filename: string
  mime: string
  size: number
  expiresAt: string
}

/** 上传并回报百分比进度；大文件不提供进度会让页面看起来卡死。 */
export function uploadTransfer(
  file: File,
  expiresIn: TransferExpiry,
  onProgress?: (percent: number) => void,
): Promise<TransferItem> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${BASE}/transfers`)
    xhr.withCredentials = true

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded / event.total) * 100))
      }
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as TransferItem)
        } catch {
          reject(new Error('响应解析失败，请稍后重试'))
        }
        return
      }
      let message = `上传失败（${xhr.status}）`
      try {
        const body = JSON.parse(xhr.responseText) as { error?: { message?: string } }
        if (body.error?.message) message = body.error.message
      } catch {
        // 非 JSON 错误响应时保留状态码提示
      }
      reject(new Error(message))
    }
    xhr.onerror = () => reject(new Error('网络异常，上传失败'))

    const form = new FormData()
    form.append('file', file, file.name)
    form.append('expiresIn', expiresIn)
    xhr.send(form)
  })
}

export async function listTransfers(): Promise<TransferItem[]> {
  const res = await fetch(`${BASE}/transfers`, { credentials: 'same-origin' })
  if (!res.ok) throw await parseError(res)
  const body = (await res.json()) as { items?: TransferItem[] }
  return body.items ?? []
}

export async function deleteTransfer(id: number): Promise<void> {
  const res = await fetch(`${BASE}/transfers/${id}`, { method: 'DELETE', credentials: 'same-origin' })
  if (!res.ok) throw await parseError(res)
}

export async function getTransferMeta(token: string): Promise<TransferMeta> {
  const res = await fetch(`${BASE}/public/transfers/${encodeURIComponent(token)}`)
  if (!res.ok) throw await parseError(res)
  return (await res.json()) as TransferMeta
}

export function transferDownloadUrl(token: string): string {
  return `${BASE}/public/transfers/${encodeURIComponent(token)}/raw`
}

/** 公开页是浏览器路由路径，需要补上当前站点 origin 才能发给别人。 */
export function transferAbsoluteUrl(path: string): string {
  return new URL(path, window.location.origin).toString()
}
