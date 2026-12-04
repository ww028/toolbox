import { useState } from 'react'
import { downloadBlob } from '@/lib/download'
import { formats, type Source } from './formats'
import { library, type Entry, type Version } from './library'
import { readExif, stripMetadata, type ExifInfo } from './metadata'

interface Props {
  source: Source
  entry: Entry | null
  onVersion: (version: Version) => void
}

export default function MetadataPanel({ source, entry, onVersion }: Props) {
  const [info, setInfo] = useState<ExifInfo[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = async () => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      setInfo(await readExif(source.file))
    } catch {
      setError('读取 EXIF 失败')
    } finally {
      setBusy(false)
    }
  }

  const clear = async () => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const blob = await stripMetadata(source.file, source.format)
      const base = source.file.name.replace(/\.[^.]+$/, '') || 'image'
      const filename = `${base}-clean.${formats[source.format].ext}`
      downloadBlob(blob, filename)
      if (entry) {
        const version = await library.addVersion(entry, blob, {
          filename,
          width: source.width,
          height: source.height,
        })
        onVersion(version)
        setNotice('已清除元数据，保存为新版本并开始下载')
      } else {
        setNotice('已清除元数据并开始下载')
      }
      setInfo([])
    } catch {
      setError('清除元数据失败，请尝试重新生成图片')
    } finally {
      setBusy(false)
    }
  }

  const hasGps = info?.some((item) => item.label === 'GPS') ?? false

  return (
    <section className="it-meta">
      <details>
        <summary>图片信息与隐私</summary>
        <p className="it-hint">查看相机、拍摄参数与 GPS；可去掉元数据后下载，避免把位置信息一起发出去。</p>
        <div className="it-meta-actions">
          <button type="button" className="ghost-button" disabled={busy} onClick={() => void load()}>
            {busy ? '处理中…' : '读取 EXIF'}
          </button>
          <button type="button" className="ghost-button" disabled={busy} onClick={() => void clear()}>
            清除元数据并下载
          </button>
        </div>
        {error && <p className="it-error" role="alert">{error}</p>}
        {notice && <p className="it-meta-notice">{notice}</p>}
        {hasGps && <p className="it-meta-warning">这张图片包含 GPS 位置，分享前建议清除元数据。</p>}
        {info === null ? (
          <p className="it-hint">点击「读取 EXIF」查看图片里的元数据。</p>
        ) : info.length === 0 ? (
          <p className="it-hint">未检测到可读 EXIF 信息。</p>
        ) : (
          <dl className="it-meta-list">
            {info.map((item) => (
              <div key={item.label}>
                <dt>{item.label}</dt>
                <dd>{item.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </details>
    </section>
  )
}
