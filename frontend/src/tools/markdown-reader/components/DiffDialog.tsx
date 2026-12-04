import { useMemo } from 'react'
import { createPortal } from 'react-dom'
import { diffLines } from 'diff'

interface Row {
  kind: 'same' | 'add' | 'del'
  text: string
  oldNo?: number
  newNo?: number
}

function buildRows(parts: ReturnType<typeof diffLines>): Row[] {
  const rows: Row[] = []
  let oldLine = 1
  let newLine = 1

  for (const part of parts) {
    const lines = part.value.split('\n')
    if (lines[lines.length - 1] === '') lines.pop()
    for (const line of lines) {
      if (part.added) {
        rows.push({ kind: 'add', text: line, newNo: newLine })
        newLine += 1
      } else if (part.removed) {
        rows.push({ kind: 'del', text: line, oldNo: oldLine })
        oldLine += 1
      } else {
        rows.push({ kind: 'same', text: line, oldNo: oldLine, newNo: newLine })
        oldLine += 1
        newLine += 1
      }
    }
  }
  return rows
}

interface Props {
  open: boolean
  leftLabel: string
  rightLabel: string
  left: string
  right: string
  onClose: () => void
}

export function DiffDialog({ open, leftLabel, rightLabel, left, right, onClose }: Props) {
  const rows = useMemo(() => (open ? buildRows(diffLines(left, right)) : []), [open, left, right])
  const stats = useMemo(() => {
    let added = 0
    let removed = 0
    for (const row of rows) {
      if (row.kind === 'add') added += 1
      if (row.kind === 'del') removed += 1
    }
    return { added, removed }
  }, [rows])

  if (!open) return null

  return createPortal(
    <div className="md-diff-backdrop" onClick={onClose}>
      <div
        className="md-diff-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="文档对比"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="md-diff-head">
          <div>
            <h2>文档对比</h2>
            <p>
              {leftLabel} → {rightLabel}
            </p>
          </div>
          <button type="button" className="ghost-button" onClick={onClose}>
            关闭
          </button>
        </header>
        <div className="md-diff-summary">
          新增 {stats.added} 行 · 删除 {stats.removed} 行
        </div>
        <div className="md-diff">
          {stats.added === 0 && stats.removed === 0 ? (
            <p className="md-diff-empty">两侧内容一致。</p>
          ) : (
            rows.map((row, index) => (
              <div key={index} className={`md-diff-row is-${row.kind}`}>
                <span className="md-diff-no">{row.oldNo ?? ''}</span>
                <span className="md-diff-no">{row.newNo ?? ''}</span>
                <span className="md-diff-sign">
                  {row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' '}
                </span>
                <span className="md-diff-text">{row.text || ' '}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
