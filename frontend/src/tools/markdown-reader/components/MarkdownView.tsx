import { Children, cloneElement, isValidElement, useMemo, useState } from 'react'
import type { ComponentPropsWithoutRef, ReactElement, ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import type { Components, ExtraProps } from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import rehypeSlug from 'rehype-slug'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import 'katex/dist/katex.min.css'

import { normalizeMarkdown } from '@/lib/md/normalize'
import { CodeBlock } from './CodeBlock'

/** 点击勾选框时回传「在原始 Markdown 里的字符偏移」和期望的新状态 */
export type ToggleHandler = (offset: number, checked: boolean) => void

interface Props {
  content: string
  onToggleTask?: ToggleHandler
}

/**
 * 渲染管线：remark-gfm（表格/任务列表）→ remark-math → rehype-katex，
 * rehype-slug 生成与目录一致的锚点。
 * 不开启 rehype-raw，Markdown 里的 HTML 一律按文本处理，天然防 XSS。
 */
export function MarkdownView({ content, onToggleTask }: Props) {
  // 归一化保持字符数不变，node.position 偏移仍可直接用于原文
  const normalized = useMemo(() => normalizeMarkdown(content), [content])
  const components: Components = {
    pre: PreRenderer,
    a: LinkRenderer,
    img: ImageRenderer,
    table: TableRenderer,
    li: (props) => <ListItem {...props} content={content} onToggleTask={onToggleTask} />,
    p: ({ node, children, ...props }) => {
      const marker = leadingMarker(content, node?.position, false)
      return <p {...props}>{marker ? renderCellChildren(children, marker, onToggleTask) : children}</p>
    },
    td: (props) => <TableCell {...props} content={content} onToggleTask={onToggleTask} />,
  }

  // 正文首个 H1 已作为页面标题展示，这里隐藏但保留节点，避免字符偏移错位
  const hideFirstH1 = /^#\s/.test(content.trimStart())

  return (
    <div className={`markdown-body${hideFirstH1 ? ' is-title-inlined' : ''}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex, rehypeSlug]}
        components={components}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  )
}

function PreRenderer({ children }: ComponentPropsWithoutRef<'pre'>) {
  const child = Children.toArray(children)[0]
  if (!isValidElement(child)) {
    return <pre>{children}</pre>
  }

  const props = child.props as { className?: string; children?: ReactNode }
  const language = /language-([\w-]+)/.exec(props.className ?? '')?.[1] ?? ''
  const code = textOf(props.children).replace(/\n$/, '')

  return <CodeBlock code={code} lang={language} />
}

function LinkRenderer({ href, children, ...rest }: ComponentPropsWithoutRef<'a'>) {
  const external = href?.startsWith('http')
  return (
    <a
      {...rest}
      href={href}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
    >
      {children}
    </a>
  )
}

function ImageRenderer({ src, alt }: ComponentPropsWithoutRef<'img'>) {
  const [broken, setBroken] = useState(false)

  if (broken || !src) {
    return (
      <span className="md-image-fallback">
        {alt ? `图片加载失败：${alt}` : '图片加载失败'}
        {src ? `（${src}）` : ''}
      </span>
    )
  }

  return <img src={src} alt={alt ?? ''} loading="lazy" onError={() => setBroken(true)} />
}

function TableRenderer({ children }: ComponentPropsWithoutRef<'table'>) {
  return (
    <div className="table-scroll">
      <table>{children}</table>
    </div>
  )
}

/* ---------- 任务列表：把只读的 input 换成可点击 ---------- */

type ListItemProps = ComponentPropsWithoutRef<'li'> & ExtraProps & {
  content: string
  onToggleTask?: ToggleHandler
}

function ListItem({ node, className, children, content, onToggleTask, ...rest }: ListItemProps) {
  const isTask = className?.includes('task-list-item')
  const marker = isTask && onToggleTask
    ? markerNear(content, node?.position?.start?.offset, node?.position?.end?.offset)
    : null

  if (!marker) {
    return (
      <li className={className} {...rest}>
        {children}
      </li>
    )
  }

  const interactive = withCheckboxHandler(children, () => onToggleTask?.(marker.offset, !marker.checked), marker.offset)
  return (
    <li className={className} {...rest}>
      {interactive}
    </li>
  )
}

/** 递归找到 input[type=checkbox]，换成可点击版本 */
function withCheckboxHandler(children: ReactNode, onChange: () => void, offset: number): ReactNode {
  return Children.map(children, (child) => {
    if (!isValidElement(child)) return child
    const props = child.props as { type?: string; children?: ReactNode }

    if (props.type === 'checkbox') {
      const input = child as ReactElement<Record<string, unknown>>
      return cloneElement(input, { disabled: false, onChange, 'data-task-offset': offset })
    }
    if (props.children) {
      return cloneElement(child as ReactElement<{ children?: ReactNode }>, {
        children: withCheckboxHandler(props.children, onChange, offset),
      })
    }
    return child
  })
}

/* ---------- 表格单元格里的 [ ] / [x] ---------- */

type CellProps = ComponentPropsWithoutRef<'td'> & ExtraProps & {
  content: string
  onToggleTask?: ToggleHandler
}

function TableCell({ node, children, content, onToggleTask, ...rest }: CellProps) {
  const marker = leadingMarker(content, node?.position, true)

  return <td {...rest}>{renderCellChildren(children, marker, onToggleTask)}</td>
}

const CELL_PREFIX = /^\s*\[([ xX]?)\]\s*/

function renderCellChildren(children: ReactNode, marker: Marker | null, onToggleTask?: ToggleHandler): ReactNode {
  const list = Children.toArray(children)
  const first = list[0]
  if (!marker || typeof first !== 'string') return children

  const match = CELL_PREFIX.exec(first)
  if (!match) return children

  const checked = marker.checked
  const rest = first.slice(match[0].length)

  if (onToggleTask) {
    list[0] = (
      <button
        key="cell-checkbox"
        type="button"
        className={`md-checkbox md-checkbox--button${checked ? ' is-checked' : ''}`}
        aria-pressed={checked}
        data-task-offset={marker.offset}
        onClick={() => onToggleTask(marker.offset, !checked)}
      />
    )
  } else {
    list[0] = (
      <span key="cell-checkbox" className={`md-checkbox${checked ? ' is-checked' : ''}`} aria-hidden="true" />
    )
  }

  if (rest) list.splice(1, 0, <span key="cell-checkbox-rest">{rest}</span>)
  return list
}

/* ---------- 定位原始 Markdown 里的标记 ---------- */

interface Marker {
  offset: number
  checked: boolean
}

function markerNear(content: string, start?: number, end?: number): Marker | null {
  if (typeof start !== 'number') return null
  const slice = content.slice(start, Math.min(end ?? content.length, start + 200))
  const match = /\[([ xX])\]/.exec(slice)
  if (!match) return null
  return { offset: start + match.index, checked: match[1].toLowerCase() === 'x' }
}

function leadingMarker(content: string, position: NonNullable<ExtraProps['node']>['position'], cell: boolean): Marker | null {
  const start = position?.start.offset
  const end = position?.end.offset
  if (start === undefined || end === undefined) return null
  const pattern = cell ? /^(\|?[ \t]*)\[([ xX]?)\]/ : /^()\[([ xX]?)\](?=\s|$)/
  const match = pattern.exec(content.slice(start, end))
  if (!match) return null
  return { offset: start + match[1].length, checked: match[2].toLowerCase() === 'x' }
}

/* ---------- 工具函数 ---------- */

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children)
  return ''
}
