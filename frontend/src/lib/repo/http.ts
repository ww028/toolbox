import { api, rawFileUrl } from '@/lib/api/client'
import type {
  DocumentRepository,
  FileDetail,
  FilePage,
  FileSummary,
  ListParams,
  UploadResult,
} from './types'

/** 服务器形态：同源 /api/v1，Cookie 或后续鉴权由浏览器自动处理 */
export const httpRepository: DocumentRepository = {
  listFiles: (params: ListParams = {}): Promise<FilePage> => api.listFiles(params),

  getFile: (id: number): Promise<FileDetail> => api.getFile(id),

  uploadFiles: (files: File[]): Promise<UploadResult> => api.uploadFiles(files),

  renameFile: (id: number, title: string): Promise<FileSummary> => api.renameFile(id, title),

  saveContent: (id: number, content: string, baseRevision: number): Promise<FileDetail> =>
    api.saveContent(id, content, baseRevision),

  deleteFile: (id: number): Promise<void> => api.deleteFile(id),

  async downloadFile(id: number, filename: string): Promise<void> {
    triggerDownload(rawFileUrl(id), filename)
  },
}

function triggerDownload(href: string, filename: string) {
  const anchor = document.createElement('a')
  anchor.href = href
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
}
