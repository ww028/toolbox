import { useMemo, useState } from 'react'
import { buildHighlights, collectMatches } from '../utils/regex'

const FLAGS = ['g', 'i', 'm', 's', 'u', 'y'] as const

export default function RegexTool() {
  const [pattern, setPattern] = useState('')
  const [flags, setFlags] = useState<string[]>(['g'])
  const [text, setText] = useState('')
  const [replacement, setReplacement] = useState('')

  const flagString = flags.join('')

  const compiled = useMemo(() => {
    if (!pattern) return { error: '', flagString }
    try {
      // 只用于合法性检查，实际匹配由 collectMatches 创建新实例
      new RegExp(pattern, flagString)
      return { error: '', flagString }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error), flagString }
    }
  }, [pattern, flagString])

  const matches = useMemo(() => {
    if (!pattern || compiled.error || !text) return []
    try {
      return collectMatches(pattern, flagString, text)
    } catch {
      return []
    }
  }, [pattern, flagString, compiled.error, text])

  const segments = useMemo(() => buildHighlights(text, matches), [text, matches])

  const replaced = useMemo(() => {
    if (!pattern || compiled.error || !text) return ''
    try {
      return text.replace(new RegExp(pattern, flagString), replacement)
    } catch {
      return ''
    }
  }, [pattern, flagString, compiled.error, text, replacement])

  return (
    <section className="tt-panel">
      <header className="tt-head">
        <div>
          <h2 className="tt-title">正则测试</h2>
          <p className="tt-desc">实时高亮匹配、查看分组，并预览替换结果。匹配在当前页面完成。</p>
        </div>
        <div className="tt-pills" role="group" aria-label="正则 flags">
          {FLAGS.map((flag) => (
            <button
              key={flag}
              type="button"
              className={`tt-pill tt-pill--flag${flags.includes(flag) ? ' is-active' : ''}`}
              aria-pressed={flags.includes(flag)}
              onClick={() =>
                setFlags((current) =>
                  current.includes(flag) ? current.filter((item) => item !== flag) : [...current, flag],
                )
              }
            >
              {flag}
            </button>
          ))}
        </div>
      </header>

      <label className="tt-field">
        <span className="tt-label">表达式</span>
        <input
          className="tt-input tt-input--mono"
          value={pattern}
          onChange={(event) => setPattern(event.target.value)}
          spellCheck={false}
          placeholder="例如 \b\w+@\w+\.\w+\b"
        />
      </label>
      {compiled.error && <p className="tt-notice is-error">{compiled.error}</p>}

      <div className="tt-editor-grid">
        <label className="tt-field">
          <span className="tt-label">测试文本</span>
          <textarea
            className="tt-textarea"
            value={text}
            onChange={(event) => setText(event.target.value)}
            spellCheck={false}
            placeholder="粘贴要匹配的文本"
          />
        </label>
        <div className="tt-field">
          <span className="tt-label">
            匹配预览
            <span className="tt-hint">{matches.length} 处</span>
          </span>
          <pre className="tt-regex-preview">
            {segments.map((segment, index) =>
              segment.matched ? <mark key={index}>{segment.text}</mark> : <span key={index}>{segment.text}</span>,
            )}
            {!text && <span className="tt-placeholder">匹配到的内容会高亮显示</span>}
          </pre>
        </div>
      </div>

      <div className="tt-editor-grid">
        <label className="tt-field">
          <span className="tt-label">替换为</span>
          <input
            className="tt-input tt-input--mono"
            value={replacement}
            onChange={(event) => setReplacement(event.target.value)}
            spellCheck={false}
            placeholder="支持 $1、$& 等替换语法"
          />
        </label>
        <div className="tt-field">
          <span className="tt-label">替换预览</span>
          <pre className="tt-code">{replaced || '填写替换内容后显示预览'}</pre>
        </div>
      </div>

      <div className="tt-match-list">
        {matches.slice(0, 50).map((match, index) => (
          <div key={`${match.start}-${index}`} className="tt-match-item">
            <span className="tt-match-index">#{index + 1}</span>
            <span className="tt-match-text">{match.text.length > 160 ? `${match.text.slice(0, 160)}…` : match.text}</span>
            {match.groups.length > 0 && (
              <span className="tt-match-groups">
                {match.groups.map((group, groupIndex) => (
                  <span key={groupIndex} className="tt-badge">
                    ${groupIndex + 1}: {group || '空'}
                  </span>
                ))}
              </span>
            )}
          </div>
        ))}
        {matches.length > 50 && <p className="tt-hint">仅展示前 50 处匹配。</p>}
      </div>

      {!flags.includes('g') && (
        <p className="tt-hint">当前没有 g 标记：替换只会作用于第一处，高亮仍展示前 500 处匹配。</p>
      )}
    </section>
  )
}
