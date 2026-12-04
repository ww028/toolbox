import { useMemo, useState } from 'react'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { parse as parseJsonWithErrors, printParseErrorCode, type ParseError } from 'jsonc-parser'
import { downloadText } from '@/lib/download'
import CopyButton from './CopyButton'
import JsonTree from './JsonTree'

type Notice = { kind: 'ok' | 'error'; text: string } | null

const JSON_ERROR_LABELS: Record<string, string> = {
  InvalidSymbol: '无法识别的字符',
  InvalidNumberFormat: '数字格式错误',
  PropertyNameExpected: '应为属性名',
  ValueExpected: '应为值',
  ColonExpected: '缺少冒号',
  CommaExpected: '缺少逗号',
  CloseBraceExpected: '缺少右花括号',
  CloseBracketExpected: '缺少右方括号',
  EndOfFileExpected: '文件末尾存在多余内容',
  InvalidCommentToken: '不允许注释',
  UnexpectedEndOfComment: '注释未结束',
  UnexpectedEndOfString: '字符串未结束',
  UnexpectedEndOfNumber: '数字未结束',
  InvalidUnicode: 'Unicode 转义错误',
  InvalidEscapeCharacter: '非法转义字符',
  InvalidCharacter: '非法字符',
}

function locateJsonError(source: string): string | null {
  const errors: ParseError[] = []
  parseJsonWithErrors(source, errors, { allowTrailingComma: false, disallowComments: true })
  const first = errors[0]
  if (!first) return null
  const before = source.slice(0, first.offset).split('\n')
  const line = before.length
  const column = (before[before.length - 1]?.length ?? 0) + 1
  const code = printParseErrorCode(first.error)
  return `${JSON_ERROR_LABELS[code] ?? code}（第 ${line} 行第 ${column} 列）`
}

function formatJsonError(source: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const located = locateJsonError(source)
  return located ? `${message}（${located}）` : message
}

function formatYamlError(error: unknown): string {
  if (error instanceof Error && 'linePos' in error) {
    const linePos = (error as { linePos?: Array<{ line: number; col: number }> }).linePos
    if (linePos?.[0]) return `${error.message}（第 ${linePos[0].line} 行第 ${linePos[0].col} 列）`
  }
  return error instanceof Error ? error.message : String(error)
}

export default function JsonTool() {
  const [input, setInput] = useState('')
  const [output, setOutput] = useState('')
  const [indent, setIndent] = useState(2)
  const [notice, setNotice] = useState<Notice>(null)
  const [outputKind, setOutputKind] = useState<'json' | 'yaml'>('json')
  const [parsed, setParsed] = useState<{ value: unknown } | null>(null)
  const [viewMode, setViewMode] = useState<'tree' | 'text'>('tree')
  const [treeKey, setTreeKey] = useState(0)

  const empty = useMemo(() => input.trim().length === 0, [input])

  const runJson = (action: 'format' | 'minify' | 'validate') => {
    if (empty) {
      setNotice({ kind: 'error', text: '请先输入 JSON 内容' })
      return
    }
    try {
      const value: unknown = JSON.parse(input)
      if (action === 'validate') {
        setNotice({ kind: 'ok', text: 'JSON 合法' })
        return
      }
      const text = JSON.stringify(value, null, action === 'minify' ? 0 : indent)
      setOutput(text)
      setOutputKind('json')
      setParsed({ value })
      setViewMode(action === 'minify' ? 'text' : 'tree')
      setTreeKey((current) => current + 1)
      setNotice({ kind: 'ok', text: action === 'minify' ? '已压缩' : '已格式化' })
    } catch (error) {
      setNotice({ kind: 'error', text: formatJsonError(input, error) })
    }
  }

  const toYaml = () => {
    if (empty) {
      setNotice({ kind: 'error', text: '请先输入 JSON 内容' })
      return
    }
    try {
      const value: unknown = JSON.parse(input)
      setOutput(stringifyYaml(value, { indent, lineWidth: 0 }))
      setOutputKind('yaml')
      setParsed(null)
      setViewMode('text')
      setNotice({ kind: 'ok', text: '已转换为 YAML' })
    } catch (error) {
      setNotice({ kind: 'error', text: formatJsonError(input, error) })
    }
  }

  const fromYaml = () => {
    if (empty) {
      setNotice({ kind: 'error', text: '请先输入 YAML 内容' })
      return
    }
    try {
      const value: unknown = parseYaml(input)
      setOutput(JSON.stringify(value, null, indent))
      setOutputKind('json')
      setParsed({ value })
      setViewMode('tree')
      setTreeKey((current) => current + 1)
      setNotice({ kind: 'ok', text: 'YAML 已转换为 JSON' })
    } catch (error) {
      setNotice({ kind: 'error', text: formatYamlError(error) })
    }
  }

  return (
    <section className="tt-panel">
      <header className="tt-head">
        <div>
          <h2 className="tt-title">JSON / YAML</h2>
          <p className="tt-desc">格式化、压缩、校验，或在两种格式之间转换。所有内容只在当前页面处理。</p>
        </div>
        <div className="tt-pills" role="group" aria-label="缩进">
          {[2, 4].map((value) => (
            <button
              key={value}
              type="button"
              className={`tt-pill${indent === value ? ' is-active' : ''}`}
              onClick={() => setIndent(value)}
            >
              {value} 空格
            </button>
          ))}
        </div>
      </header>

      <div className="tt-actions">
        <button type="button" className="primary-button" onClick={() => runJson('format')}>
          格式化
        </button>
        <button type="button" className="ghost-button" onClick={() => runJson('minify')}>
          压缩
        </button>
        <button type="button" className="ghost-button" onClick={() => runJson('validate')}>
          校验
        </button>
        <button type="button" className="ghost-button" onClick={toYaml}>
          JSON → YAML
        </button>
        <button type="button" className="ghost-button" onClick={fromYaml}>
          YAML → JSON
        </button>
        <button
          type="button"
          className="ghost-button"
          onClick={() => {
            setInput('')
            setOutput('')
            setParsed(null)
            setViewMode('tree')
            setNotice(null)
          }}
        >
          清空
        </button>
      </div>

      {notice && (
        <p className={`tt-notice ${notice.kind === 'ok' ? 'is-ok' : 'is-error'}`}>{notice.text}</p>
      )}

      <div className="tt-editor-grid tt-editor-grid--json">
        <label className="tt-field">
          <span className="tt-label">输入</span>
          <textarea
            className="tt-textarea"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            spellCheck={false}
            placeholder={'{\n  "name": "toolbox",\n  "tags": ["json", "yaml"]\n}'}
          />
        </label>
        <label className="tt-field">
          <span className="tt-label">
            输出
            <span className="tt-label__actions">
              {outputKind === 'json' && output && (
                <span className="jt-mode" role="group" aria-label="输出视图">
                  <button
                    type="button"
                    className={`ghost-button${viewMode === 'tree' ? ' is-active' : ''}`}
                    aria-pressed={viewMode === 'tree'}
                    onClick={() => setViewMode('tree')}
                  >
                    树形
                  </button>
                  <button
                    type="button"
                    className={`ghost-button${viewMode === 'text' ? ' is-active' : ''}`}
                    aria-pressed={viewMode === 'text'}
                    onClick={() => setViewMode('text')}
                  >
                    文本
                  </button>
                </span>
              )}
              <CopyButton text={output} />
              <button
                type="button"
                className="ghost-button"
                disabled={!output}
                onClick={() =>
                  downloadText(
                    output,
                    outputKind === 'yaml' ? 'toolbox.yaml' : 'toolbox.json',
                    outputKind === 'yaml' ? 'text/yaml;charset=utf-8' : 'application/json;charset=utf-8',
                  )
                }
              >
                下载
              </button>
            </span>
          </span>
          {outputKind === 'json' && viewMode === 'tree' && parsed ? (
            <JsonTree key={treeKey} value={parsed.value} />
          ) : (
            <textarea
              className="tt-textarea tt-textarea--output"
              value={output}
              readOnly
              spellCheck={false}
              placeholder="处理结果会出现在这里"
            />
          )}
        </label>
      </div>
      <p className="tt-hint">
        YAML 转换使用安全的默认解析，不会执行自定义标签；超过 5 MB 的文本建议分段处理。
      </p>
    </section>
  )
}
