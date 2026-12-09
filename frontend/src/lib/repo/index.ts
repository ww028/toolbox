import { httpRepository } from './http'
import { localRepository } from './local'
import type { Capabilities, DocumentRepository } from './types'

/**
 * 构建时决定形态：
 * - VITE_MODE=local：纯前端版，数据存 IndexedDB，产物可当静态站点分发
 * - 其它（默认）：服务器版，走 /api/v1 + 邮箱登录
 * 页面只依赖 repo / capabilities，不直接判断模式。
 */
const rawMode = (import.meta.env.VITE_MODE as string | undefined)?.trim().toLowerCase()
export const isLocalMode = rawMode === 'local'

export const repo: DocumentRepository = isLocalMode ? localRepository : httpRepository

export const capabilities: Capabilities = {
  // 两版都支持导出；覆盖式导入只在纯前端版，避免覆盖账号数据
  canExport: true,
  canImport: isLocalMode,
  // 共享链接需要服务端公开读取入口，纯前端版没有服务端
  canShare: !isLocalMode,
  canLogin: !isLocalMode,
  canSync: !isLocalMode,
}

export * from './types'
