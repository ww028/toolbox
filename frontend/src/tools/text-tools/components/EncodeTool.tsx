import { useMemo, useState } from 'react'
import { decodeBase64, encodeBase64 } from '../utils/base64'
import CopyButton from './CopyButton'

type Mode = 'base64' | 'url' | 'jwt'

function Base64Panel({ active }: { active: boolean }) {
  const [input, setInput] = useState('')
  const [output, setOutput] = useState('')
  const [urlSafe, setUrlSafe] = useState(false)
  const [error, setError] = useState('')

  const encode = () => {
    try {
      setOutput(encodeBase64(input, urlSafe))
      setError('')
    } catch {
      setError('编码失败，请检查输入内容')
    }
  }

  const decode = () => {
    try {
      setOutput(decodeBase64(input))
      setError('')
    } catch {
      setError('不是有效的 Base64 内容')
    }
  }

  return (
    <div hidden={!active} className="tt-subpanel">
      <div className="tt-actions">
        <button type="button" className="primary-button" onClick={encode}>
          编码
        </button>
        <button type="button" className="ghost-button" onClick={decode}>
          解码
        </button>
        <button
          type="button"
          className="ghost-button"
          onClick={() => {
            setInput(output)
            setOutput(input)
            setError('')
          }}
        >
          交换
        </button>
        <label className="tt-checkbox">
          <input
            type="checkbox"
            checked={urlSafe}
            onChange={(event) => setUrlSafe(event.target.checked)}
          />
          URL-safe（-_，去掉 =）
        </label>
      </div>
      {error && <p className="tt-notice is-error">{error}</p>}
      <div className="tt-editor-grid">
        <label className="tt-field">
          <span className="tt-label">输入</span>
          <textarea
            className="tt-textarea"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            spellCheck={false}
            placeholder="支持中文、emoji 与换行"
          />
        </label>
        <label className="tt-field">
          <span className="tt-label">
            输出
            <span className="tt-label__actions">
              <CopyButton text={output} />
            </span>
          </span>
          <textarea
            className="tt-textarea tt-textarea--output"
            value={output}
            readOnly
            spellCheck={false}
            placeholder="结果会出现在这里"
          />
        </label>
      </div>
    </div>
  )
}

function UrlPanel({ active }: { active: boolean }) {
  const [input, setInput] = useState('')
  const [output, setOutput] = useState('')
  const [error, setError] = useState('')

  const run = (kind: 'component' | 'full', direction: 'encode' | 'decode') => {
    try {
      if (direction === 'encode') {
        setOutput(kind === 'component' ? encodeURIComponent(input) : encodeURI(input))
      } else {
        setOutput(kind === 'component' ? decodeURIComponent(input) : decodeURI(input))
      }
      setError('')
    } catch {
      setError('解码失败，输入里可能有非法的百分号转义')
    }
  }

  return (
    <div hidden={!active} className="tt-subpanel">
      <div className="tt-actions">
        <button type="button" className="primary-button" onClick={() => run('component', 'encode')}>
          编码组件
        </button>
        <button type="button" className="ghost-button" onClick={() => run('component', 'decode')}>
          解码组件
        </button>
        <button
          type="button"
          className="ghost-button"
          onClick={() => run('full', 'encode')}
        >
          编码整串
        </button>
        <button type="button" className="ghost-button" onClick={() => run('full', 'decode')}>
          解码整串
        </button>
        <button
          type="button"
          className="ghost-button"
          onClick={() => {
            setInput(output)
            setOutput(input)
            setError('')
          }}
        >
          交换
        </button>
      </div>
      {error && <p className="tt-notice is-error">{error}</p>}
      <div className="tt-editor-grid">
        <label className="tt-field">
          <span className="tt-label">输入</span>
          <textarea
            className="tt-textarea"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            spellCheck={false}
            placeholder="https://example.com/search?q=你好 世界"
          />
        </label>
        <label className="tt-field">
          <span className="tt-label">
            输出
            <span className="tt-label__actions">
              <CopyButton text={output} />
            </span>
          </span>
          <textarea
            className="tt-textarea tt-textarea--output"
            value={output}
            readOnly
            spellCheck={false}
          />
        </label>
      </div>
      <p className="tt-hint">组件模式会转义 `:/?&=` 等分隔符；整串模式保留 URL 结构，只转义内容。</p>
    </div>
  )
}

type JwtResult =
  | { error: string }
  | {
      header: string
      payload: string
      payloadObject: Record<string, unknown>
    }

function decodeJwt(token: string): JwtResult {
  const trimmed = token.trim()
  if (!trimmed) return { error: '请先粘贴 JWT' }
  const parts = trimmed.split('.')
  if (parts.length !== 3) return { error: 'JWT 应包含由两个点分隔的三段内容' }
  try {
    const header = JSON.parse(decodeBase64(parts[0])) as unknown
    const payload = JSON.parse(decodeBase64(parts[1])) as unknown
    if (typeof payload !== 'object' || payload === null) {
      return { error: 'Payload 不是 JSON 对象' }
    }
    return {
      header: JSON.stringify(header, null, 2),
      payload: JSON.stringify(payload, null, 2),
      payloadObject: payload as Record<string, unknown>,
    }
  } catch {
    return { error: '解码失败，请确认这是有效的 JWT' }
  }
}

function compactJson(text: string): string {
  return text.replace(/\n/g, ' ').replace(/\s+/g, ' ')
}

function JwtPanel({ active }: { active: boolean }) {
  const [input, setInput] = useState('')
  const result = useMemo(() => decodeJwt(input), [input])

  let meta: string[] = []
  let expired = false
  let issued = ''
  let notBefore = ''
  if ('payloadObject' in result) {
    const { exp, iat, nbf } = result.payloadObject
    const format = (value: unknown) =>
      typeof value === 'number'
        ? new Date(value * 1000).toLocaleString('zh-CN', { hour12: false })
        : ''
    if (typeof exp === 'number') {
      expired = exp * 1000 < Date.now()
      meta.push(`过期时间：${format(exp)}${expired ? '（已过期）' : ''}`)
    }
    if (typeof iat === 'number') issued = format(iat)
    if (typeof nbf === 'number') notBefore = format(nbf)
    if (issued) meta.push(`签发时间：${issued}`)
    if (notBefore) meta.push(`生效时间：${notBefore}`)
  }

  return (
    <div hidden={!active} className="tt-subpanel">
      <label className="tt-field">
        <span className="tt-label">JWT</span>
        <textarea
          className="tt-textarea tt-textarea--sm"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          spellCheck={false}
          placeholder="粘贴 xxxxx.yyyyy.zzzzz"
        />
      </label>
      <p className="tt-hint">只做 Base64URL 解码与格式化，不校验签名，也不代表令牌可信。</p>
      {'error' in result ? (
        input.trim() && <p className="tt-notice is-error">{result.error}</p>
      ) : (
        <>
          <div className="tt-meta">
            <span className={`tt-badge${expired ? ' is-danger' : ' is-ok'}`}>
              {expired ? '已过期' : '未过期（未校验签名）'}
            </span>
            {meta.map((item) => (
              <span key={item} className="tt-meta__item">
                {item}
              </span>
            ))}
          </div>
          <div className="tt-editor-grid">
            <div className="tt-field">
              <span className="tt-label">
                Header
                <span className="tt-label__actions">
                  <CopyButton text={result.header} />
                </span>
              </span>
              <pre className="tt-code">{result.header}</pre>
            </div>
            <div className="tt-field">
              <span className="tt-label">
                Payload
                <span className="tt-label__actions">
                  <CopyButton text={result.payload} />
                </span>
              </span>
              <pre className="tt-code">{result.payload}</pre>
            </div>
          </div>
          <p className="tt-hint">签名段：{compactJson(input.trim().split('.')[2] ?? '').slice(0, 80)}…</p>
        </>
      )}
    </div>
  )
}

export default function EncodeTool() {
  const [mode, setMode] = useState<Mode>('base64')

  return (
    <section className="tt-panel">
      <header className="tt-head">
        <div>
          <h2 className="tt-title">编码转换</h2>
          <p className="tt-desc">Base64、URL 与 JWT 的编解码，全部在浏览器本地完成。</p>
        </div>
        <div className="tt-pills" role="tablist" aria-label="编码类型">
          {(
            [
              ['base64', 'Base64'],
              ['url', 'URL'],
              ['jwt', 'JWT'],
            ] as Array<[Mode, string]>
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              className={`tt-pill${mode === value ? ' is-active' : ''}`}
              onClick={() => setMode(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      <Base64Panel active={mode === 'base64'} />
      <UrlPanel active={mode === 'url'} />
      <JwtPanel active={mode === 'jwt'} />
    </section>
  )
}
