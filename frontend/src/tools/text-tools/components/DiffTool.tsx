import { useMemo, useState } from 'react'
import { createTwoFilesPatch, diffLines } from 'diff'
import { downloadText } from '@/lib/download'
import CopyButton from './CopyButton'

const MAX_LINES = 5000

function normalizeWhitespace(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
}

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

export default function DiffTool() {
  const [left, setLeft] = useState('')
  const [right, setRight] = useState('')
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false)

  const prepared = useMemo(() => {
    const leftLines = left.split('\n')
    const rightLines = right.split('\n')
    const truncated = leftLines.length > MAX_LINES || rightLines.length > MAX_LINES
    return {
      left: leftLines.slice(0, MAX_LINES).join('\n'),
      right: rightLines.slice(0, MAX_LINES).join('\n'),
      truncated,
    }
  }, [left, right])

  const parts = useMemo(() => {
    if (!left && !right) return []
    const oldText = ignoreWhitespace ? normalizeWhitespace(prepared.left) : prepared.left
    const newText = ignoreWhitespace ? normalizeWhitespace(prepared.right) : prepared.right
    return diffLines(oldText, newText)
  }, [prepared, ignoreWhitespace, left, right])

  const rows = useMemo(() => buildRows(parts), [parts])
  const stats = useMemo(() => {
    let added = 0
    let removed = 0
    for (const row of rows) {
      if (row.kind === 'add') added += 1
      if (row.kind === 'del') removed += 1
    }
    return { added, removed }
  }, [rows])

  const patch = useMemo(() => {
    if (!left && !right) return ''
    const oldText = ignoreWhitespace ? normalizeWhitespace(prepared.left) : prepared.left
    const newText = ignoreWhitespace ? normalizeWhitespace(prepared.right) : prepared.right
    return createTwoFilesPatch('原文.txt', '新文.txt', oldText, newText)
  }, [prepared, ignoreWhitespace, left, right])

  return (
    <section className="tt-panel">
      <header className="tt-head">
        <div>
          <h2 className="tt-title">文本对比</h2>
          <p className="tt-desc">按行比较两段文本，绿色为新增、红色为删除。适合对比配置、文档或接口返回。</p>
        </div>
        <label className="tt-checkbox">
          <input
            type="checkbox"
            checked={ignoreWhitespace}
            onChange={(event) => setIgnoreWhitespace(event.target.checked)}
          />
          忽略空白
        </label>
      </header>

      <div className="tt-editor-grid">
        <label className="tt-field">
          <span className="tt-label">原文</span>
          <textarea
            className="tt-textarea tt-textarea--diff"
            value={left}
            onChange={(event) => setLeft(event.target.value)}
            spellCheck={false}
            placeholder="粘贴旧版本内容"
          />
        </label>
        <label className="tt-field">
          <span className="tt-label">新文</span>
          <textarea
            className="tt-textarea tt-textarea--diff"
            value={right}
            onChange={(event) => setRight(event.target.value)}
            spellCheck={false}
            placeholder="粘贴新版本内容"
          />
        </label>
      </div>

      <div className="tt-actions tt-actions--between">
        <span className="tt-hint">
          新增 {stats.added} 行 · 删除 {stats.removed} 行
          {prepared.truncated && `（超过 ${MAX_LINES} 行，仅对比前 ${MAX_LINES} 行）`}
        </span>
        <span className="tt-actions">
          <CopyButton text={patch} label="复制 diff" />
          <button
            type="button"
            className="ghost-button"
            disabled={!patch}
            onClick={() => downloadText(patch, 'toolbox-diff.diff', 'text/plain;charset=utf-8')}
          >
            下载 .diff
          </button>
        </span>
      </div>

      <div className="tt-diff" role="region" aria-label="对比结果">
        {rows.length === 0 ? (
          <p className="tt-empty">在两侧输入内容后，这里会显示逐行差异。</p>
        ) : (
          rows.map((row, index) => (
            <div key={index} className={`tt-diff__row is-${row.kind}`}>
              <span className="tt-diff__no">{row.oldNo ?? ''}</span>
              <span className="tt-diff__no">{row.newNo ?? ''}</span>
              <span className="tt-diff__sign">
                {row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' '}
              </span>
              <span className="tt-diff__text">{row.text || ' '}</span>
            </div>
          ))
        )}
      </div>
    </section>
  )
}
