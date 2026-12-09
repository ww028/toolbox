/** 文档仓储契约：页面只依赖这个接口，服务器版与纯前端版各有一套实现。 */

export interface FileSummary {
  id: number
  title: string
  filename: string
  size: number
  revision: number
  createdAt: string
  updatedAt: string
}

export interface FileDetail extends FileSummary {
  content: string
}

export interface FilePage {
  items: FileSummary[]
  total: number
  page: number
  pageSize: number
}

export interface UploadFailure {
  filename: string
  code: string
  message: string
}

export interface UploadResult {
  items: FileSummary[]
  duplicated: FileSummary[]
  failures: UploadFailure[]
}

export interface ListParams {
  q?: string
  page?: number
  pageSize?: number
}

export interface ImportResult {
  imported: number
  skipped: number
}

export interface DocumentRepository {
  listFiles(params?: ListParams): Promise<FilePage>
  getFile(id: number): Promise<FileDetail>
  uploadFiles(files: File[]): Promise<UploadResult>
  renameFile(id: number, title: string): Promise<FileSummary>
  /** baseRevision 乐观锁：版本不一致时抛 409 */
  saveContent(id: number, content: string, baseRevision: number): Promise<FileDetail>
  deleteFile(id: number): Promise<void>
  /** 浏览器里直接触发下载，两种形态各自取数据 */
  downloadFile(id: number, filename: string): Promise<void>
  /** 仅纯前端版：整库导出 / 导入，作为本地备份手段 */
  exportAll?(): Promise<Blob>
  importAll?(file: File): Promise<ImportResult>
}

/** 两种形态的能力差异集中声明，界面按能力渲染，不用散落的模式判断 */
export interface Capabilities {
  /** 导出备份：服务器版导出当前账号数据，纯前端版导出浏览器数据 */
  canExport: boolean
  /** 覆盖式导入备份：仅纯前端版，避免覆盖账号数据 */
  canImport: boolean
  /** 共享只读链接（需要服务端） */
  canShare: boolean
  /** 账号登录 */
  canLogin: boolean
  /** 数据是否跨设备同步 */
  canSync: boolean
}
