export type ToolStatus = 'planned' | 'building' | 'ready'

export interface ToolMeta {
  /** URL 片段，同时是 src/tools 下的目录名 */
  slug: string
  name: string
  description: string
  status: ToolStatus
}

/**
 * 工具注册表：唯一需要手工维护的清单。
 * 新增工具时在这里加一条，侧栏、首页、路由会一起生效
 * （路由仍需在 router/index.tsx 挂一行，避免动态 import 路径的模糊性）。
 */
export const TOOLS: ToolMeta[] = [
  {
    slug: 'markdown-reader',
    name: 'Markdown 阅读器',
    description: '把 Markdown 渲染成接近飞书文档的阅读体验，支持目录、代码高亮、公式。',
    status: 'ready',
  },
  {
    slug: 'text-tools',
    name: '文本与编码',
    description: 'JSON/YAML、文本对比、Base64/URL/JWT、Hash、时间戳、UUID 与正则测试。',
    status: 'ready',
  },
  {
    slug: 'pdf-tools',
    name: 'PDF 工具箱',
    description: '合并、拆分、整理页面、图片转 PDF、PDF 转图片。',
    status: 'ready',
  },
  {
    slug: 'archive-tools',
    name: 'ZIP 工具',
    description: '在浏览器内打包文件或文件夹，解压 ZIP 并重新打包选中条目。',
    status: 'ready',
  },
  {
    slug: 'image-tools',
    name: '图片处理',
    description: '在浏览器内压缩图片、调整宽高，转换 JPEG、PNG 和 WebP。',
    status: 'ready',
  },
  {
    slug: 'image-compose',
    name: '拼图与切图',
    description: '多图拼长图、单图切九宫格，支持间距、背景色与 ZIP 下载。',
    status: 'ready',
  },
  {
    slug: 'qr-tools',
    name: '二维码工具',
    description: '生成可下载的二维码，或上传图片识别二维码内容。',
    status: 'ready',
  },
  {
    slug: 'sheet-tools',
    name: '表格工具',
    description: '打开 CSV、TSV 或 Excel，排序、搜索并导出 CSV / JSON。',
    status: 'ready',
  },
  {
    slug: 'ebook-reader',
    name: '电子书阅读器',
    description: '打开 EPUB 电子书，支持目录、翻页、字号和阅读进度。',
    status: 'ready',
  },
]
