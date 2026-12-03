import { useEffect, useState } from 'react'
import { downloadText } from '@/lib/download'
import CopyButton from './CopyButton'

function createUuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export default function UuidTool() {
  const [count, setCount] = useState(5)
  const [uppercase, setUppercase] = useState(false)
  const [hyphens, setHyphens] = useState(true)
  const [list, setList] = useState<string[]>([])

  useEffect(() => {
    const total = Math.min(100, Math.max(1, Math.floor(count) || 1))
    const next = Array.from({ length: total }, () => {
      let value = createUuid()
      if (!hyphens) value = value.replace(/-/g, '')
      if (uppercase) value = value.toUpperCase()
      return value
    })
    setList(next)
  }, [count, uppercase, hyphens])

  const output = list.join('\n')

  return (
    <section className="tt-panel">
      <header className="tt-head">
        <div>
          <h2 className="tt-title">UUID</h2>
          <p className="tt-desc">批量生成 UUID v4，适合造测试数据或唯一键。</p>
        </div>
        <div className="tt-pills" role="group" aria-label="UUID 选项">
          <label className="tt-checkbox">
            <input
              type="checkbox"
              checked={uppercase}
              onChange={(event) => setUppercase(event.target.checked)}
            />
            大写
          </label>
          <label className="tt-checkbox">
            <input
              type="checkbox"
              checked={hyphens}
              onChange={(event) => setHyphens(event.target.checked)}
            />
            连字符
          </label>
        </div>
      </header>

      <div className="tt-actions">
        <label className="tt-inline-field">
          <span>数量</span>
          <input
            className="tt-input tt-input--number"
            type="number"
            min={1}
            max={100}
            value={count}
            onChange={(event) => {
              const next = Number(event.target.value)
              setCount(Number.isFinite(next) ? Math.min(100, Math.max(1, next)) : 1)
            }}
          />
        </label>
        <button type="button" className="primary-button" onClick={() => setCount((value) => value)}>
          重新生成
        </button>
        <CopyButton text={output} label="复制全部" />
        <button
          type="button"
          className="ghost-button"
          disabled={!output}
          onClick={() => downloadText(output, 'uuid.txt')}
        >
          下载 .txt
        </button>
      </div>

      <label className="tt-field">
        <span className="tt-label">结果</span>
        <textarea className="tt-textarea tt-textarea--output" value={output} readOnly spellCheck={false} />
      </label>
      <p className="tt-hint">数量范围 1–100；每次打开页面或修改选项都会重新生成。</p>
    </section>
  )
}
