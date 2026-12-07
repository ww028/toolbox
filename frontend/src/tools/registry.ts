export type ToolStatus = 'planned' | 'building' | 'ready'
export type ToolCategory = 'reading' | 'image' | 'file' | 'dev' | 'life'

export interface ToolMeta {
  /** URL 片段，同时是 src/tools 下的目录名 */
  slug: string
  name: string
  description: string
  status: ToolStatus
  category: ToolCategory
  /** 只有服务器版可用（纯前端版显示「仅服务器版」徽标） */
  requiresServer?: boolean
}

export const CATEGORY_LABEL: Record<ToolCategory, string> = {
  reading: '阅读',
  image: '图片',
  file: '文件',
  dev: '开发',
  life: '生活',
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
    category: 'reading',
  },
  {
    slug: 'text-tools',
    name: '文本与编码',
    description: 'JSON/YAML、文本对比、Base64/URL/JWT、Hash、时间戳、UUID 与正则测试。',
    status: 'ready',
    category: 'dev',
  },
  {
    slug: 'pdf-tools',
    name: 'PDF 工具箱',
    description: '合并、拆分、整理页面、图片转 PDF、PDF 转图片。',
    status: 'ready',
    category: 'file',
  },
  {
    slug: 'archive-tools',
    name: 'ZIP 工具',
    description: '在浏览器内打包文件或文件夹，解压 ZIP 并重新打包选中条目。',
    status: 'ready',
    category: 'file',
  },
  {
    slug: 'image-tools',
    name: '图片处理',
    description: '压缩、调尺寸、转格式，多图拼长图、宫格切图与 2–9 张多图拼图。',
    status: 'ready',
    category: 'image',
  },
  {
    slug: 'qr-tools',
    name: '二维码工具',
    description: '生成可下载的二维码，或上传图片识别二维码内容。',
    status: 'ready',
    category: 'image',
  },
  {
    slug: 'sheet-tools',
    name: '表格工具',
    description: '打开 CSV、TSV 或 Excel，排序、搜索并导出 CSV / JSON。',
    status: 'ready',
    category: 'file',
  },
  {
    slug: 'ebook-reader',
    name: '电子书阅读器',
    description: '打开 EPUB 电子书，支持目录、翻页、字号和阅读进度。',
    status: 'ready',
    category: 'reading',
  },
  {
    slug: 'packing-list',
    name: '出行清单',
    description: '按场景维护可复用的物品清单，出行前逐项勾选并保留未带记录。',
    status: 'ready',
    category: 'life',
  },
  {
    slug: 'file-transfer',
    name: '文件中转站',
    description: '上传文件生成短期公开链接与二维码，到期自动失效。',
    status: 'ready',
    category: 'file',
    requiresServer: true,
  },
  {
    slug: 'office-convert',
    name: 'Office 转换',
    description: 'Word / PPT 转 PDF，文本型 PDF 转 Word；文件只在服务器内处理。',
    status: 'ready',
    category: 'file',
    requiresServer: true,
  },
]
