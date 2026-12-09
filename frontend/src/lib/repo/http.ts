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

  // 服务器版导出当前账号的全部文档，格式与纯前端版备份一致
  async exportAll(): Promise<Blob> {
    const pageSize = 100
    const documents: { title: string; filename: string; content: string; createdAt: string; updatedAt: string }[] = []
    for (let page = 1; ; page += 1) {
      const data = await api.listFiles({ page, pageSize })
      const details = await Promise.all(data.items.map(item => api.getFile(item.id)))
      for (const doc of details) {
        documents.push({
          title: doc.title,
          filename: doc.filename,
          content: doc.content,
          createdAt: doc.createdAt,
          updatedAt: doc.updatedAt,
        })
      }
      if (data.items.length === 0 || page * pageSize >= data.total) break
    }
    const payload = { version: 1, exportedAt: new Date().toISOString(), documents }
    return new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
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
