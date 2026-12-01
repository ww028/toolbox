/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 构建形态：local = 纯前端版；其它或未设置 = 服务器版 */
  readonly VITE_MODE?: string
  /** 服务器版接口前缀，默认 /api/v1 */
  readonly VITE_API_BASE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
