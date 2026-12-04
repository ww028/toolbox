import { useMemo, useState } from 'react'

interface Props {
  value: unknown
}

interface ContainerInfo {
  path: string
  depth: number
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPrimitive(value: unknown): value is string | number | boolean | null {
  return value === null || typeof value !== 'object'
}

function escapePointer(key: string): string {
  return key.replace(/~/g, '~0').replace(/\//g, '~1')
}

function collectContainers(value: unknown, path = '$', depth = 0, list: ContainerInfo[] = []): ContainerInfo[] {
  if (Array.isArray(value)) {
    if (value.length > 0) list.push({ path, depth })
    value.forEach((item, index) => collectContainers(item, `${path}/${index}`, depth + 1, list))
  } else if (isObject(value)) {
    const keys = Object.keys(value)
    if (keys.length > 0) list.push({ path, depth })
    keys.forEach((key) => collectContainers(value[key], `${path}/${escapePointer(key)}`, depth + 1, list))
  }
  return list
}

function primitiveText(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value)
  if (value === null) return 'null'
  return String(value)
}

function primitiveClass(value: unknown): string {
  if (typeof value === 'string') return 'jt-value--string'
  if (typeof value === 'number') return 'jt-value--number'
  if (typeof value === 'boolean') return 'jt-value--boolean'
  return 'jt-value--null'
}

function InlineArray({ value }: { value: unknown[] }) {
  return (
    <span className="jt-inline">
      <span className="jt-punct">[</span>
      {value.map((item, index) => (
        <span key={index}>
          <span className={`jt-value ${primitiveClass(item)}`}>{primitiveText(item)}</span>
          {index < value.length - 1 && <span className="jt-punct">, </span>}
        </span>
      ))}
      <span className="jt-punct">]</span>
    </span>
  )
}

interface NodeProps {
  name?: string
  value: unknown
  path: string
  comma: boolean
  collapsed: Set<string>
  onToggle: (path: string) => void
}

function JsonNode({ name, value, path, comma, collapsed, onToggle }: NodeProps) {
  const isArray = Array.isArray(value)
  const object = isObject(value)
  const entries: Array<[string, unknown]> = isArray
    ? value.map((item, index) => [String(index), item])
    : object
      ? Object.entries(value)
      : []
  const open = !collapsed.has(path)
  const inlineArray = isArray && entries.length > 0 && entries.length <= 8 && value.every(isPrimitive)

  const prefix = (
    <>
      {name !== undefined && <span className="jt-key">{JSON.stringify(name)}</span>}
      {name !== undefined && <span className="jt-punct jt-colon">:</span>}
    </>
  )

  if (!isArray && !object) {
    return (
      <div className="jt-line">
        <span className="jt-toggle jt-toggle--empty" />
        {prefix}
        <span className={`jt-value ${primitiveClass(value)}`}>{primitiveText(value)}</span>
        {comma && <span className="jt-punct">,</span>}
      </div>
    )
  }

  if (inlineArray) {
    return (
      <div className="jt-line">
        <span className="jt-toggle jt-toggle--empty" />
        {prefix}
        <InlineArray value={value as unknown[]} />
        {comma && <span className="jt-punct">,</span>}
      </div>
    )
  }

  if (entries.length === 0) {
    return (
      <div className="jt-line">
        <span className="jt-toggle jt-toggle--empty" />
        {prefix}
        <span className="jt-punct">{isArray ? '[]' : '{}'}</span>
        {comma && <span className="jt-punct">,</span>}
      </div>
    )
  }

  const openSymbol = isArray ? '[' : '{'
  const closeSymbol = isArray ? ']' : '}'

  return (
    <>
      <div className="jt-line">
        <button
          type="button"
          className="jt-toggle"
          aria-expanded={open}
          aria-label={`${open ? '收起' : '展开'} ${name ?? (isArray ? '数组' : '对象')}`}
          onClick={() => onToggle(path)}
        >
          {open ? '▾' : '▸'}
        </button>
        {prefix}
        <span className="jt-punct">{openSymbol}</span>
        {!open && (
          <>
            <span className="jt-punct">…{closeSymbol}</span>
            <span className="jt-count">{isArray ? `${entries.length} 项` : `${entries.length} 个字段`}</span>
            {comma && <span className="jt-punct">,</span>}
          </>
        )}
      </div>
      {open && (
        <>
          <div className="jt-children">
            {entries.map(([key, child], index) => (
              <JsonNode
                key={key}
                name={isArray ? undefined : key}
                value={child}
                path={`${path}/${escapePointer(key)}`}
                comma={index < entries.length - 1}
                collapsed={collapsed}
                onToggle={onToggle}
              />
            ))}
          </div>
          <div className="jt-line">
            <span className="jt-toggle jt-toggle--empty" />
            <span className="jt-punct">{closeSymbol}</span>
            {comma && <span className="jt-punct">,</span>}
          </div>
        </>
      )}
    </>
  )
}

export default function JsonTree({ value }: Props) {
  const containers = useMemo(() => collectContainers(value), [value])
  const [collapsed, setCollapsed] = useState<Set<string>>(
    () => new Set(containers.filter((item) => item.depth >= 2).map((item) => item.path)),
  )

  const toggle = (path: string) => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  return (
    <div className="jt-viewer">
      <div className="jt-toolbar">
        <span>可折叠查看</span>
        <span className="jt-toolbar__actions">
          <button
            type="button"
            className="ghost-button"
            disabled={containers.length === 0}
            onClick={() => setCollapsed(new Set())}
          >
            展开全部
          </button>
          <button
            type="button"
            className="ghost-button"
            disabled={containers.length === 0}
            onClick={() => setCollapsed(new Set(containers.map((item) => item.path)))}
          >
            收起全部
          </button>
        </span>
      </div>
      <div className="jt-tree">
        <JsonNode value={value} path="$" comma={false} collapsed={collapsed} onToggle={toggle} />
      </div>
    </div>
  )
}
