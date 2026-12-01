/**
 * Markdown 渲染管线入口（待实现）
 *
 * 计划：
 *   remark-parse → remark-gfm → remark-math
 *   → rehype-katex → rehype-slug → rehype-sanitize（并保留允许的 HTML）
 *   → 自定义 React 组件（代码块、图片、heading 生成锚点）
 *
 * 目录（TOC）也从这里产出的 mdast 提取，避免再解析一遍。
 */
export const PIPELINE_TYPE = 'mdast -> hast -> React'
