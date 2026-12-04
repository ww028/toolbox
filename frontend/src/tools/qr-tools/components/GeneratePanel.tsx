import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { downloadBlob } from '@/lib/download'

type Level = 'L' | 'M' | 'Q' | 'H'

const SIZES = [256, 512, 1024]
const LEVELS: Array<{ value: Level; label: string; hint: string }> = [
  { value: 'L', label: 'L', hint: '约 7% 容错' },
  { value: 'M', label: 'M', hint: '约 15% 容错' },
  { value: 'Q', label: 'Q', hint: '约 25% 容错' },
  { value: 'H', label: 'H', hint: '约 30% 容错' },
]

export default function GeneratePanel() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [text, setText] = useState('')
  const [size, setSize] = useState(512)
  const [level, setLevel] = useState<Level>('M')
  const [dark, setDark] = useState('#000000')
  const [light, setLight] = useState('#ffffff')
  const [margin, setMargin] = useState(2)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    if (!text.trim()) {
      const ctx = canvas.getContext('2d')
      ctx?.clearRect(0, 0, canvas.width, canvas.height)
      setReady(false)
      setError('')
      return
    }

    const timer = window.setTimeout(() => {
      void QRCode.toCanvas(canvas, text, {
        width: size,
        margin,
        errorCorrectionLevel: level,
        color: { dark, light },
      })
        .then(() => {
          canvas.style.width = ''
          canvas.style.height = ''
          setReady(true)
          setError('')
        })
        .catch(() => {
          setReady(false)
          setError('生成失败，请缩短内容或降低容错级别')
        })
    }, 150)

    return () => window.clearTimeout(timer)
  }, [text, size, level, dark, light, margin])

  const download = () => {
    const canvas = canvasRef.current
    if (!canvas || !ready) return
    canvas.toBlob((blob) => {
      if (blob) downloadBlob(blob, 'qr-code.png')
    }, 'image/png')
  }

  const sameColor = dark.toLowerCase() === light.toLowerCase()

  return (
    <section className="qr-panel">
      <header className="qr-head">
        <div>
          <h2 className="qr-title">生成二维码</h2>
          <p className="qr-desc">输入文本或网址，生成可下载的 PNG 二维码；内容不会上传。</p>
        </div>
      </header>

      <label className="qr-field">
        <span className="qr-label">文本 / 网址</span>
        <textarea
          className="qr-textarea"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="例如 https://example.com 或一段文字"
          spellCheck={false}
        />
      </label>

      <div className="qr-options">
        <div className="qr-option-row">
          <span className="qr-option-label">尺寸</span>
          <div className="qr-pills" role="group" aria-label="二维码尺寸">
            {SIZES.map((value) => (
              <button key={value} type="button" className={`qr-pill${size === value ? ' is-active' : ''}`} onClick={() => setSize(value)}>
                {value}px
              </button>
            ))}
          </div>
        </div>
        <div className="qr-option-row">
          <span className="qr-option-label">容错级别</span>
          <div className="qr-pills" role="group" aria-label="容错级别">
            {LEVELS.map((item) => (
              <button
                key={item.value}
                type="button"
                title={item.hint}
                className={`qr-pill${level === item.value ? ' is-active' : ''}`}
                onClick={() => setLevel(item.value)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <span className="qr-hint">{LEVELS.find((item) => item.value === level)?.hint}</span>
        </div>
        <div className="qr-option-row">
          <span className="qr-option-label">静区边距</span>
          <input
            className="qr-input"
            type="number"
            min={0}
            max={10}
            value={margin}
            onChange={(event) => setMargin(Math.min(10, Math.max(0, Number(event.target.value) || 0)))}
          />
        </div>
        <div className="qr-option-row">
          <label className="qr-option-label" htmlFor="qr-dark">前景色</label>
          <input id="qr-dark" type="color" value={dark} onChange={(event) => setDark(event.target.value)} />
          <label className="qr-option-label" htmlFor="qr-light">背景色</label>
          <input id="qr-light" type="color" value={light} onChange={(event) => setLight(event.target.value)} />
        </div>
      </div>

      {sameColor && <p className="qr-notice is-warn">前景色与背景色相同，扫码工具可能无法识别。</p>}
      {error && <p className="qr-notice is-error">{error}</p>}

      <div className="qr-preview">
        <canvas ref={canvasRef} aria-label="二维码预览" />
        {!text.trim() && <p className="qr-empty">输入内容后这里会出现二维码。</p>}
      </div>

      <div className="qr-actions">
        <button type="button" className="primary-button" disabled={!ready} onClick={download}>
          下载 PNG
        </button>
        <button type="button" className="ghost-button" disabled={!text} onClick={() => setText('')}>
          清空
        </button>
      </div>
    </section>
  )
}
