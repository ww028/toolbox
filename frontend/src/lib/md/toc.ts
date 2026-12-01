import GithubSlugger from 'github-slugger'
import remarkParse from 'remark-parse'
import { unified } from 'unified'

export interface TocItem {
  id: string
  text: string
  depth: number
}

interface MdNode {
  type: string
  depth?: number
  children?: MdNode[]
}

/**
 * 从 Markdown 提取目录。
 * id 用 github-slugger 生成，与 rehype-slug 的规则保持一致，
 * 否则目录点了跳不过去。
 */
export function extractToc(markdown: string): TocItem[] {
  const tree = unified().use(remarkParse).parse(markdown) as unknown as MdNode
  const slugger = new GithubSlugger()
  const items: TocItem[] = []

  const walk = (node: MdNode) => {
    if (node.type === 'heading' && node.depth && node.depth >= 2 && node.depth <= 3) {
      const text = nodeText(node)
      if (text) items.push({ id: slugger.slug(text), text, depth: node.depth })
      return
    }
    node.children?.forEach(walk)
  }

  walk(tree)
  return items
}

/** 正文首个一级标题已经作为页面标题展示，渲染前去掉，避免重复。 */
export function stripLeadingH1(markdown: string): string {
  const lines = markdown.split('\n')
  let index = 0
  while (index < lines.length && lines[index].trim() === '') index += 1

  if (index < lines.length && /^#\s+/.test(lines[index].trim())) {
    return lines
      .slice(index + 1)
      .join('\n')
      .replace(/^\n+/, '')
  }
  return markdown
}

function nodeText(node: MdNode): string {
  const value = (node as unknown as { value?: string }).value
  if (typeof value === 'string') return value
  if (!node.children?.length) return ''
  return node.children.map(nodeText).join('').trim()
}
