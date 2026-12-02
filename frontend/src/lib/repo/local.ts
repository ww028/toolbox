/**
 * 纯前端形态：数据存在浏览器 IndexedDB，不依赖任何后端。
 * 字段与服务器版完全一致（含 revision），这样页面逻辑只有一份。
 */
import { ApiError } from '@/lib/api/client'
import { byteSize, contentChecksum, extractTitle, isMarkdownFile } from '@/lib/doc'
import { insertDocument, readAll, readOne, removeDocument, updateDocument, type DocRecord } from './local-store'
import type {
  DocumentRepository,
  FileDetail,
  FilePage,
  FileSummary,
  ImportResult,
  ListParams,
  UploadResult,
} from './types'

const MAX_UPLOAD_BYTES = 10 << 20
const TITLE_MAX = 200

function toSummary(record: DocRecord): FileSummary {
  const { content: _content, checksum: _checksum, ...summary } = record
  return summary
}

function conflictError(): ApiError {
  return new ApiError('文件已被修改，请刷新后重试', 409, 'revision_conflict')
}

export const localRepository: DocumentRepository = {
  async listFiles(params: ListParams = {}): Promise<FilePage> {
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 20
    const query = (params.q ?? '').trim().toLowerCase()
    let records = await readAll()
    if (query) {
      records = records.filter(
        (record) => record.title.toLowerCase().includes(query) || record.filename.toLowerCase().includes(query),
      )
    }
    records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id)
    const start = (page - 1) * pageSize
    return {
      items: records.slice(start, start + pageSize).map(toSummary),
      total: records.length,
      page,
      pageSize,
    }
  },

  async getFile(id: number): Promise<FileDetail> {
    const record = await readOne(id)
    if (!record) throw new ApiError('文件不存在', 404, 'not_found')
    const { checksum: _checksum, ...detail } = record
    return detail
  },

  async uploadFiles(files: File[]): Promise<UploadResult> {
    const result: UploadResult = { items: [], duplicated: [], failures: [] }

    for (const file of files) {
      const failure = (code: string, message: string) => result.failures.push({ filename: file.name, code, message })
      if (!isMarkdownFile(file.name)) {
        failure('unsupported_type', '只支持 .md / .markdown / .mdown / .txt')
        continue
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        failure('too_large', '单文件超过 10MB')
        continue
      }
      const content = await file.text()
      const now = new Date().toISOString()
      const { record, created } = await insertDocument({
        title: extractTitle(content, file.name),
        filename: file.name,
        size: byteSize(content),
        revision: 0,
        createdAt: now,
        updatedAt: now,
        content,
        checksum: await contentChecksum(content),
      })
      result[created ? 'items' : 'duplicated'].push(toSummary(record))
    }
    return result
  },

  async renameFile(id: number, title: string): Promise<FileSummary> {
    const trimmed = title.trim()
    if (!trimmed || trimmed.length > TITLE_MAX) {
      throw new ApiError('标题长度需在 1–200 字之间', 400, 'invalid_title')
    }
    const updated = await updateDocument(id, (record) => ({ ...record, title: trimmed, updatedAt: new Date().toISOString() }))
    return toSummary(updated)
  },

  async saveContent(id: number, content: string, baseRevision: number): Promise<FileDetail> {
    const checksum = await contentChecksum(content)
    const updated = await updateDocument(id, (record) => {
      if (record.revision !== baseRevision) throw conflictError()
      return { ...record, title: extractTitle(content, record.filename), content, checksum,
        size: byteSize(content), revision: record.revision + 1, updatedAt: new Date().toISOString() }
    })
    const { checksum: _checksum, ...detail } = updated
    return detail
  },

  async deleteFile(id: number): Promise<void> {
    await removeDocument(id)
  },

  async downloadFile(id: number, filename: string): Promise<void> {
    const record = await readOne(id)
    if (!record) throw new ApiError('文件不存在', 404, 'not_found')
    const blob = new Blob([record.content], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename || `${record.title}.md`
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  },

  async exportAll(): Promise<Blob> {
    const records = await readAll()
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      documents: records.map((record) => ({
        title: record.title,
        filename: record.filename,
        content: record.content,
        checksum: record.checksum,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      })),
    }
    return new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  },

  async importAll(file: File): Promise<ImportResult> {
    const parsed = JSON.parse(await file.text()) as {
      documents?: { title?: string; filename?: string; content?: string; checksum?: string; createdAt?: string; updatedAt?: string }[]
    }
    const documents = parsed.documents ?? []
    if (!Array.isArray(documents)) throw new ApiError('备份文件格式不正确', 400, 'invalid_backup')
    let imported = 0
    let skipped = 0
    for (const doc of documents) {
      if (typeof doc.content !== 'string' || !doc.content.trim()) {
        skipped += 1
        continue
      }
      const now = new Date().toISOString()
      const filename = doc.filename?.trim() || 'imported.md'
      const { created } = await insertDocument({
        title: (doc.title?.trim() || extractTitle(doc.content, filename)).slice(0, TITLE_MAX),
        filename,
        size: byteSize(doc.content),
        revision: 0,
        createdAt: doc.createdAt || now,
        updatedAt: doc.updatedAt || now,
        content: doc.content,
        checksum: await contentChecksum(doc.content),
      })
      if (created) imported += 1
      else skipped += 1
    }
    return { imported, skipped }
  },
}
