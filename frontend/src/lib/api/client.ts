/**
 * 后端接口层：前端的唯一出网口（服务器形态）。
 * 开发时由 Vite 代理 /api → 127.0.0.1:18080，生产环境同域部署直接命中。
 * 类型定义与仓储层共用 lib/repo/types，避免两处漂移。
 */
import type {
  FileDetail,
  FilePage,
  FileSummary,
  UploadResult,
} from '@/lib/repo/types'

export type { FileDetail, FilePage, FileSummary, UploadFailure, UploadResult } from '@/lib/repo/types'

export const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api/v1'

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export async function parseError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string } }
    if (body.error?.message) {
      return new ApiError(body.error.message, res.status, body.error.code ?? 'unknown')
    }
  } catch {
    // 非 JSON 错误页（如 Nginx 413）走下面的状态码兜底
  }
  if (res.status === 413) {
    return new ApiError('上传内容超过服务器限制，请压缩文件或联系管理员调大上传上限', 413, 'file_too_large')
  }
  if (res.status === 401) {
    return new ApiError('登录已失效，请重新登录', 401, 'unauthenticated')
  }
  return new ApiError(`请求失败（${res.status}）`, res.status, 'unknown')
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  })
  if (!res.ok) throw await parseError(res)
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

/** 原文下载地址，带 Content-Disposition，直接放 <a download> 即可 */
export function rawFileUrl(id: number | string): string {
  return `${BASE}/files/${id}/raw`
}

export const api = {  listFiles: (params: { q?: string; page?: number; pageSize?: number } = {}) => {
    const query = new URLSearchParams()
    if (params.q) query.set('q', params.q)
    if (params.page) query.set('page', String(params.page))
    if (params.pageSize) query.set('pageSize', String(params.pageSize))
    const suffix = query.toString()
    return request<FilePage>(`/files${suffix ? `?${suffix}` : ''}`)
  },

  getFile: (id: number | string) => request<FileDetail>(`/files/${id}`),

  renameFile: (id: number | string, title: string) =>
    request<FileSummary>(`/files/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    }),

  deleteFile: (id: number | string) => request<void>(`/files/${id}`, { method: 'DELETE' }),

  /** 保存正文（勾选任务状态等），baseRevision 用于乐观锁，冲突返回 409 */
  saveContent: (id: number | string, content: string, baseRevision: number) =>
    request<FileDetail>(`/files/${id}/content`, {
      method: 'PUT',
      body: JSON.stringify({ content, baseRevision }),
    }),

  uploadFiles: async (files: File[]): Promise<UploadResult> => {
    const form = new FormData()
    files.forEach((file) => form.append('files', file, file.name))

    // 不设置 Content-Type，交给浏览器补 multipart boundary
    const res = await fetch(`${BASE}/files`, { method: 'POST', body: form })
    if (!res.ok) throw await parseError(res)
    return (await res.json()) as UploadResult
  },
}
