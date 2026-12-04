import { useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'
import { copyText } from '@/lib/clipboard'

export default function DecodePanel() {
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copyState, setCopyState] = useState<'idle' | 'done' | 'fail'>('idle')
  const urlRef = useRef('')

  useEffect(() => {
    urlRef.current = url
  }, [url])

  useEffect(() => {
    return () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    }
  }, [])

  const decode = async (file: File) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      setError('仅支持 JPEG、PNG、WebP 图片')
      return
    }
    if (file.size > 20 * 1024 * 1024) {
      setError('图片超过 20 MB，请先压缩后再试')
      return
    }

    setBusy(true)
    setError('')
    setResult('')
    const nextUrl = URL.createObjectURL(file)
    try {
      const image = new Image()
      image.src = nextUrl
      await image.decode()
      if (image.naturalWidth * image.naturalHeight > 20_000_000) {
        throw new Error('图片像素过大，请先缩小后再试')
      }

      const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight))
      const width = Math.max(1, Math.round(image.naturalWidth * scale))
      const height = Math.max(1, Math.round(image.naturalHeight * scale))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) throw new Error('无法创建画布')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, width, height)
      ctx.drawImage(image, 0, 0, width, height)
      const pixels = ctx.getImageData(0, 0, width, height)
      const code = jsQR(pixels.data, width, height, { inversionAttempts: 'attemptBoth' })
      canvas.width = canvas.height = 0

      if (!code?.data) {
        setError('未识别到二维码，请换一张更清晰、完整的图片')
        return
      }

      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
      setUrl(nextUrl)
      setName(file.name)
      setResult(code.data)
    } catch (cause) {
      URL.revokeObjectURL(nextUrl)
      setError(cause instanceof Error ? cause.message : '识别失败，请换一张图片')
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    const ok = await copyText(result)
    setCopyState(ok ? 'done' : 'fail')
    window.setTimeout(() => setCopyState('idle'), 1500)
  }

  const isLink = /^https?:\/\//i.test(result)

  return (
    <section className="qr-panel">
      <header className="qr-head">
        <div>
          <h2 className="qr-title">识别二维码</h2>
          <p className="qr-desc">上传包含二维码的图片，在浏览器内解码，不上传服务器。</p>
        </div>
      </header>

      <label className="qr-field">
        <span className="qr-label">图片</span>
        <input
          className="qr-file"
          type="file"
          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void decode(file)
          }}
        />
      </label>

      {error && <p className="qr-notice is-error">{error}</p>}
      {busy && <p className="qr-hint">正在识别…</p>}

      {url && (
        <div className="qr-decode">
          <div className="qr-decode-preview">
            <img src={url} alt={name} />
            <span>{name}</span>
          </div>
          <div className="qr-decode-result">
            <div className="qr-decode-head">
              <span className="qr-label">识别结果</span>
              <button type="button" className="ghost-button" onClick={() => void copy()}>
                {copyState === 'done' ? '已复制' : copyState === 'fail' ? '复制失败' : '复制'}
              </button>
            </div>
            <textarea className="qr-textarea qr-textarea--result" value={result} readOnly spellCheck={false} />
            {isLink && (
              <a className="qr-link" href={result} target="_blank" rel="noopener noreferrer">
                打开链接
              </a>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
