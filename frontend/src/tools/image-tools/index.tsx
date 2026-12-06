import { Fragment, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { zipSync } from 'fflate'
import { formatKeys, formats, loadSource, type Crop, type Format, type Source } from './formats'
import { processImage, supportsWebp } from './process'
import { cropFor, defaults, displaySize, options, OutputSettings, type Settings } from './settings'
import './style.css'
import { isLocalMode } from '@/lib/repo'
import { useAuth } from '@/lib/auth'
import { safeFilename } from '@/lib/download'
// 老照片人脸增强暂不启用（同下），入口与依赖一并注释，避免未使用导入报错
// import FaceTrial from './FaceTrial'
import MetadataPanel from './MetadataPanel'
import { library, type Entry, type Version } from './library'
import { useSearchParams } from 'react-router-dom'
import LongPanel from './compose/components/LongPanel'
import GridPanel from './compose/components/GridPanel'
import GridMakePanel from './compose/components/GridMakePanel'
import './compose/style.css'

const bytes = (n: number) => n < 1000 ? `${n} B` : n < 1e6 ? `${+(n / 1000).toFixed(2)} KB` : `${+(n / 1e6).toFixed(2)} MB`
const message = (e: unknown) => {
  if (e instanceof DOMException && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED')) {
    return '浏览器本地存储空间不足，请清理站点数据或删除部分图片后重试。'
  }
  return e instanceof Error ? e.message : '处理失败，请尝试其他图片或尺寸。'
}
const accept = formatKeys.map(f => formats[f].mime).join(',')
const versionTime = (v: Version) => v.createdAt
  ? new Date(v.createdAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
  : ''
interface Result { url: string; filename: string; format: Format; size: number; width: number; height: number; unmet: boolean; original: boolean }

type Corner = 'nw' | 'ne' | 'sw' | 'se'

/** 原图上的裁剪框：比例由输出尺寸决定，可平移，也可拖四角缩放 */
function CropBox({ value, onChange }: { value: Crop; onChange: (crop: Crop) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; left: number; top: number; width: number; height: number } | null>(null)
  function down(e: ReactPointerEvent<HTMLDivElement>) {
    e.preventDefault()
    box.current?.focus()
    box.current?.setPointerCapture(e.pointerId)
    const parent = box.current?.parentElement
    if (!parent) return
    drag.current = { x: e.clientX, y: e.clientY, left: value.x, top: value.y, width: parent.clientWidth, height: parent.clientHeight }
  }
  function move(e: ReactPointerEvent<HTMLDivElement>) {
    const d = drag.current
    if (!d || !d.width || !d.height) return
    const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max)
    onChange({
      ...value,
      x: clamp(d.left + (e.clientX - d.x) / d.width, 0, 1 - value.width),
      y: clamp(d.top + (e.clientY - d.y) / d.height, 0, 1 - value.height),
    })
  }
  function up(e: ReactPointerEvent<HTMLDivElement>) {
    drag.current = null
    box.current?.releasePointerCapture(e.pointerId)
  }
  function resized(crop: Crop, corner: Corner, deltaWidth: number): Crop {
    const ratio = crop.width / crop.height
    const right = crop.x + crop.width
    const bottom = crop.y + crop.height
    let maxW: number
    if (corner === 'se') maxW = Math.min(1 - crop.x, (1 - crop.y) * ratio)
    else if (corner === 'nw') maxW = Math.min(right, bottom * ratio)
    else if (corner === 'ne') maxW = Math.min(1 - crop.x, bottom * ratio)
    else maxW = Math.min(right, (1 - crop.y) * ratio)
    const width = Math.max(0.02, Math.min(crop.width + deltaWidth, maxW))
    const height = width / ratio
    let x = crop.x, y = crop.y
    if (corner === 'nw') { x = right - width; y = bottom - height }
    else if (corner === 'ne') y = bottom - height
    else if (corner === 'sw') x = right - width
    const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max)
    return { x: clamp(x, 0, 1 - width), y: clamp(y, 0, 1 - height), width, height }
  }
  function startResize(e: ReactPointerEvent<HTMLSpanElement>, corner: Corner) {
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.focus()
    const parent = box.current?.parentElement
    if (!parent) return
    const start = { corner, px: e.clientX, crop: { ...value }, w: parent.clientWidth }
    if (!(start.w > 0 && value.width > 0 && value.height > 0)) return
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - start.px) / start.w
      const grow = corner === 'se' || corner === 'ne'
      onChange(resized(start.crop, corner, grow ? dx : -dx))
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }
  function keyResize(e: ReactKeyboardEvent<HTMLSpanElement>, corner: Corner) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    e.stopPropagation()
    const step = e.shiftKey ? 0.05 : 0.01
    onChange(resized({ ...value }, corner, e.key === 'ArrowRight' ? step : -step))
  }
  function key(e: ReactKeyboardEvent<HTMLDivElement>) {
    const step = e.shiftKey ? 0.05 : 0.01
    const move: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
    }
    const delta = move[e.key]
    if (!delta) return
    e.preventDefault()
    const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max)
    onChange({
      ...value,
      x: clamp(value.x + delta[0], 0, 1 - value.width),
      y: clamp(value.y + delta[1], 0, 1 - value.height),
    })
  }
  return <div className="it-crop">
    <div ref={box} className="it-crop-box" role="group" tabIndex={0} aria-label="裁剪区域，可拖动、缩放或用方向键移动"
      style={{ left: `${value.x * 100}%`, top: `${value.y * 100}%`, width: `${value.width * 100}%`, height: `${value.height * 100}%` }}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key}>
      {(['nw', 'ne', 'sw', 'se'] as Corner[]).map(corner =>
        <span key={corner} className={`it-crop-handle it-crop-handle--${corner}`} role="button" tabIndex={0} aria-label={`缩放裁剪框 ${corner}`}
          onPointerDown={e => startResize(e, corner)} onKeyDown={e => keyResize(e, corner)} />)}
    </div>
  </div>
}

/** 固定高度的预览舞台：按容器计算图片显示尺寸，避免页面高度随图片比例和设置内容跳动 */
function Stage({ ratio, children }: { ratio: number; children: ReactNode }) {
  const stage = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const el = stage.current
    if (!el || !(ratio > 0)) return
    const update = () => {
      const maxW = el.clientWidth - 16
      const maxH = el.clientHeight - 16
      if (maxW <= 0 || maxH <= 0) return
      const height = Math.min(maxH, maxW / ratio)
      setBox({ width: Math.round(height * ratio), height: Math.round(height) })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ratio])
  return <div className="it-stage" ref={stage}>
    <div className="it-crop-wrap" style={box.width ? { width: box.width, height: box.height } : undefined}>
      {children}
    </div>
  </div>
}

/** 原图预览：按旋转/镜像绘制到 canvas，裁剪框叠加在同一坐标系 */
function SourcePreview({ source, rotate, flipX, flipY, children }: {
  source: Source; rotate: 0 | 90 | 180 | 270; flipX: boolean; flipY: boolean; children?: ReactNode
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [image, setImage] = useState<HTMLImageElement | null>(null)
  useEffect(() => {
    let active = true
    const next = new Image()
    next.src = source.url
    void next.decode().then(() => { if (active) setImage(next) }).catch(() => {})
    return () => { active = false }
  }, [source.url])
  useEffect(() => {
    const el = canvas.current
    if (!el || !image) return
    const quarter = rotate === 90 || rotate === 270
    const tw = quarter ? image.naturalHeight : image.naturalWidth
    const th = quarter ? image.naturalWidth : image.naturalHeight
    const scale = Math.min(1, 1400 / Math.max(tw, th))
    el.width = Math.max(1, Math.round(tw * scale))
    el.height = Math.max(1, Math.round(th * scale))
    const ctx = el.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, el.width, el.height)
    ctx.imageSmoothingQuality = 'high'
    ctx.save()
    ctx.translate(el.width / 2, el.height / 2)
    ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1)
    ctx.rotate(rotate * Math.PI / 180)
    const w = image.naturalWidth * scale, h = image.naturalHeight * scale
    ctx.drawImage(image, -w / 2, -h / 2, w, h)
    ctx.restore()
  }, [image, rotate, flipX, flipY])
  return <>
    <canvas ref={canvas} aria-label="原图预览" />
    {children}
  </>
}

function Editor({ source, webp, entry, onSaved }: { source: Source; webp: boolean; entry: Entry | null; onSaved: (updated: Entry) => void }) {
  const { refresh: refreshQuota } = useAuth()
  const [settings, setSettings] = useState(() => ({ ...defaults(source), ...entry?.settings }))
  const [saving, setSaving] = useState(false)
  const saved = entry?.settings && (Object.keys(settings) as (keyof Settings)[]).every(k => settings[k] === entry.settings?.[k])
  const [result, setResult] = useState<Result | null>(null)
  const [view, setView] = useState<'original' | 'result'>('original')
  const [busy, setBusy] = useState(false)
  const [stale, setStale] = useState(false)
  const [error, setError] = useState('')
  const [versions, setVersions] = useState<Version[]>([])
  const [history, setHistory] = useState<{ version: Version; url: string } | null>(null)
  const [compare, setCompare] = useState(false)
  const [versionError, setVersionError] = useState('')
  const alive = useRef(true)
  const job = useRef<AbortController | null>(null)
  useEffect(() => () => { alive.current = false; job.current?.abort() }, [])
  useEffect(() => () => { if (result) URL.revokeObjectURL(result.url) }, [result])
  useEffect(() => () => { if (history?.url.startsWith('blob:')) URL.revokeObjectURL(history.url) }, [history])
  useEffect(() => {
    if (!entry) return
    let active = true
    library.versions(entry).then(items => { if (active) setVersions(items) })
      .catch(e => { if (active) setVersionError(`历史版本读取失败：${message(e)}`) })
    return () => { active = false }
  }, [entry?.id])

  function change(next: Settings) {
    job.current?.abort()
    job.current = null
    setBusy(false); setStale(Boolean(result) || stale); setResult(null); setView('original'); setHistory(null); setCompare(false); setError(''); setSettings(next)
  }
  async function generate() {
    if (job.current) return
    const ctl = new AbortController()
    job.current = ctl
    setBusy(true); setError(''); setVersionError('')
    try {
      const opts = options(source, settings)
      const { blob, original } = await processImage(source, opts, ctl.signal)
      if (ctl.signal.aborted) return
      const base = source.file.name.replace(/\.[^.]+$/, '') || 'image'
      const ext = formats[opts.format].ext
      const correctExt = opts.format === 'jpeg' ? /\.jpe?g$/i.test(source.file.name) : source.file.name.toLowerCase().endsWith(`.${ext}`)
      const filename = original ? (correctExt ? source.file.name : `${base}.${ext}`) : `${base}-${opts.width}x${opts.height}.${ext}`
      setResult({ url: URL.createObjectURL(blob), filename, format: opts.format, size: blob.size, width: opts.width, height: opts.height,
        unmet: opts.mode === 'target' && blob.size > opts.target, original })
      setView('result'); setStale(false); setHistory(null); setCompare(false)
      if (entry) {
        const target = entry
        void library.addVersion(target, blob, { filename, width: opts.width, height: opts.height })
          .then(v => { if (alive.current) { setVersions(prev => [v, ...prev]); void refreshQuota() } })
          .catch(e => { if (alive.current) setVersionError(`历史版本未保存：${message(e)}`) })
      }
    } catch (e) { if (!ctl.signal.aborted) setError(message(e)) }
    finally { if (!ctl.signal.aborted) { job.current = null; setBusy(false) } }
  }
  async function openHistory(version: Version) {
    if (!entry) return
    try {
      const url = await library.versionUrl(entry, version)
      setHistory({ version, url })
    } catch (e) { setVersionError(message(e)) }
  }
  async function removeVersion(version: Version) {
    if (!entry || !window.confirm('删除这个历史版本？')) return
    try {
      await library.removeVersion(entry, version)
      setVersions(prev => prev.filter(v => v.id !== version.id))
      if (history?.version.id === version.id) setHistory(null)
    } catch (e) { setVersionError(`删除失败：${message(e)}`) }
  }

  const delta = result ? (result.size - source.file.size) / source.file.size * 100 : 0
  const crop = cropFor(displaySize(source, settings.rotate), settings)
  function updateCrop(next: Crop) {
    job.current?.abort()
    job.current = null
    setBusy(false); setStale(Boolean(result) || stale); setResult(null); setView('original'); setError('')
    setSettings(prev => ({ ...prev, crop: next }))
  }
  const preview = history
    ? { url: history.url, filename: history.version.filename, format: history.version.format as Format,
      width: history.version.width, height: history.version.height, size: history.version.size }
    : view === 'result' && result ? result
    : { url: source.url, filename: source.file.name, format: source.format, width: source.width, height: source.height, size: source.file.size }
  const stageSize = !history && (view === 'original' || compare) ? displaySize(source, settings.rotate) : preview
  const download = history
    ? { url: history.url, filename: history.version.filename, unmet: false }
    : result ? { url: result.url, filename: result.filename, unmet: result.unmet } : null
  return <Fragment>
    <div className="it-editor">
      <section className="it-preview">
        <div className="it-bar"><strong>预览</strong><div className="it-tabs">
          <button aria-pressed={!history && !compare && view === 'original'} onClick={() => { setHistory(null); setCompare(false); setView('original') }}>原图</button>
          <button disabled={!result} aria-pressed={!history && !compare && view === 'result'} onClick={() => { setHistory(null); setCompare(false); setView('result') }}>结果</button>
          {!history && view === 'result' && result && <button type="button" className="it-compare"
            onPointerDown={() => setCompare(true)} onPointerUp={() => setCompare(false)} onPointerLeave={() => setCompare(false)}
            onPointerCancel={() => setCompare(false)}>按住对比</button>}
        </div></div>
        {!history && view === 'original' && crop && <div className="it-crop-tip">拖动框选择保留区域，成品按 {settings.width} × {settings.height} 输出，不会拉伸。</div>}
        <Stage ratio={stageSize.width / stageSize.height}>
          {!history && (view === 'original' || compare)
            ? <SourcePreview source={source} rotate={settings.rotate} flipX={settings.flipX} flipY={settings.flipY}>
                {!compare && crop && <CropBox value={crop} onChange={updateCrop} />}
              </SourcePreview>
            : <img src={preview.url} alt={history ? '历史版本预览' : '处理结果预览'} />}
        </Stage>
        <div className="it-caption"><strong>{preview.filename}</strong>
          <span>{formats[preview.format].label} · {preview.width} × {preview.height} px · {bytes(preview.size)}</span></div>
        {history && <div className="it-summary" aria-live="polite">
          <strong>正在查看历史版本</strong>
          <span>{formats[history.version.format as Format].label} · {history.version.width} × {history.version.height} px · {bytes(history.version.size)}</span>
          {versionTime(history.version) && <span>生成于 {versionTime(history.version)}</span>}
          <span>点击「原图」或「结果」可退出历史预览。</span>
        </div>}
        {!history && result && <div className="it-summary" aria-live="polite">
          <strong>{result.original ? '原图已符合设置，保留原始数据' : '生成结果'}</strong>
          <span>{source.width} × {source.height} → {result.width} × {result.height} px</span>
          <span>{bytes(source.file.size)} → {bytes(result.size)}（{delta === 0 ? '体积不变' : `${delta > 0 ? '增大' : '减少'} ${Math.abs(delta).toFixed(1)}%`}）</span>
          {result.unmet && <span role="status">当前尺寸下未达到目标。可缩小尺寸、放宽目标，或下载当前结果。</span>}
        </div>}
      </section>
      <section className="it-controls">
        <div className="it-bar"><strong>输出设置</strong><button className="link-button" onClick={() => change(defaults(source))}>重置</button></div>
        <OutputSettings source={source} value={settings} change={change} webp={webp} />
        {error && <p className="it-error" role="alert">{error}</p>}
        {stale && !busy && <small role="status">设置已更改，请重新生成。</small>}
        <button className="primary-button" disabled={busy} onClick={() => void generate()}>{busy ? '生成中…' : '生成结果'}</button>
        {entry && <button className="ghost-button" disabled={saving || !result || Boolean(saved)} onClick={async () => {
          setSaving(true); setError('')
          try {
            await library.save(entry, settings)
            onSaved({ ...entry, settings, revision: entry.revision + 1 })
          } catch (e) { setError(message(e)) } finally { setSaving(false) }
        }}>{saving ? '正在保存…' : saved ? '编辑设置已保存' : '保存编辑设置'}</button>}
        {download ? <a className="it-download" download={download.filename} href={download.url}>{download.unmet ? '下载当前结果（未达标）' : '下载结果'}</a>
          : <button className="ghost-button" disabled>下载结果</button>}
      </section>
    </div>
    <MetadataPanel
      source={source}
      entry={entry}
      onVersion={version => setVersions(prev => [version, ...prev])}
    />
    {entry && <section className="it-history">
      <div className="it-bar"><strong>生成历史</strong>
        <span>{versions.length ? `${versions.length} 个版本 · 最多保留 50 个` : '每次生成结果后自动保存到这里'}</span></div>
      {versionError && <p className="it-error" role="alert">{versionError}</p>}
      {versions.length > 0 && <div className="it-gallery it-gallery--history">
        {versions.map(v => <VersionCard key={v.id} entry={entry} version={v} active={history?.version.id === v.id}
          onOpen={() => void openHistory(v)} onRemove={() => void removeVersion(v)} />)}
      </div>}
    </section>}
  </Fragment>
}

function VersionCard({ entry, version, active, onOpen, onRemove }: { entry: Entry; version: Version; active: boolean; onOpen: () => void; onRemove: () => void }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let alive = true
    let made = ''
    void library.versionUrl(entry, version).then(u => {
      if (!alive) { if (u.startsWith('blob:')) URL.revokeObjectURL(u); return }
      made = u
      setUrl(u)
    }).catch(() => {})
    return () => { alive = false; if (made.startsWith('blob:')) URL.revokeObjectURL(made) }
  }, [entry.id, version.id])
  return <div className={`it-card${active ? ' is-active' : ''}`}>
    <button type="button" className="it-card-open" onClick={onOpen}>
      <span className="it-card-media">
        {url && <img src={url} alt={version.filename} loading="lazy" decoding="async" />}
      </span>
      <span className="it-card-info">
        <strong>{formats[version.format as Format]?.label ?? version.format} · {version.width} × {version.height}</strong>
        <small>{bytes(version.size)}{version.createdAt ? ` · ${versionTime(version)}` : ''}</small>
      </span>
    </button>
    <button type="button" className="it-card-remove" aria-label={`删除版本 ${version.filename}`} onClick={onRemove}>删除</button>
  </div>
}

function Card({ item, selecting, selected, onOpen, onToggle, onRemove }: {
  item: Entry; selecting: boolean; selected: boolean; onOpen: () => void; onToggle: () => void; onRemove: () => void
}) {
  const [url, setUrl] = useState('')
  const [dimensions, setDimensions] = useState('')
  useEffect(() => {
    let active = true
    let created = ''
    void library.thumb(item).then(u => {
      if (!active) { if (u.startsWith('blob:')) URL.revokeObjectURL(u); return }
      created = u
      setUrl(u)
    }).catch(() => {})
    return () => { active = false; if (created.startsWith('blob:')) URL.revokeObjectURL(created) }
  }, [item.id])
  return <div className={`it-card${selected ? ' is-selected' : ''}`}>
    <button type="button" className="it-card-open" onClick={selecting ? onToggle : onOpen}
      aria-pressed={selecting ? selected : undefined}>
      <span className="it-card-media">
        {url && <img src={url} alt={item.filename} loading="lazy" decoding="async"
          onLoad={e => setDimensions(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight} px`)} />}
      </span>
      <span className="it-card-info">
        <strong title={item.filename}>{item.filename}</strong>
        <small>{dimensions && `${dimensions} · `}{bytes(item.size)}</small>
        {item.settings && <em>已保存设置</em>}
      </span>
    </button>
    {selecting
      ? <span className="it-card-check" aria-hidden>{selected ? '✓' : ''}</span>
      : <button type="button" className="it-card-remove" aria-label={`删除 ${item.filename}`} onClick={onRemove}>删除</button>}
  </div>
}

const PAGE_SIZE = 24

function uniqueName(name: string, used: Record<string, unknown>) {
  if (!(name in used)) return name
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  let i = 2
  while (`${base}-${i}${ext}` in used) i++
  return `${base}-${i}${ext}`
}

const IMAGE_TABS = [
  { id: 'process', label: '图片处理' },
  { id: 'long', label: '长图拼接' },
  { id: 'grid', label: '宫格切图' },
  { id: 'grid-make', label: '多图拼图' },
] as const

type ImageTabId = (typeof IMAGE_TABS)[number]['id']

export default function ImageToolsPage() {
  const [params, setParams] = useSearchParams()
  const requested = params.get('tab')
  const active = (IMAGE_TABS.find((tab) => tab.id === requested)?.id ?? 'process') as ImageTabId

  return (
    <section className="page image-tools-shell">
      <header className="page-header">
        <div>
          <h1 className="page__title">图片处理</h1>
          <p className="page__subtitle">
            压缩、调尺寸、转格式、长图拼接、宫格切图与多图拼图，全部在浏览器内完成。
            {isLocalMode ? '原图保存在当前浏览器。' : '原图保存在当前登录账号。'}
          </p>
        </div>
      </header>

      <div className="it-tab-layout">
        <nav className="it-subnav" aria-label="图片处理分类">
          {IMAGE_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`it-subnav__item${active === tab.id ? ' is-active' : ''}`}
              aria-current={active === tab.id ? 'page' : undefined}
              onClick={() => setParams({ tab: tab.id })}
            >
              {tab.label}
            </button>
          ))}
        </nav>
        <div className="it-tab-content">
          {active === 'process' && <ImageProcessWorkspace />}
          {active === 'long' && <LongPanel />}
          {active === 'grid' && <GridPanel />}
          {active === 'grid-make' && <GridMakePanel />}
        </div>
      </div>
    </section>
  )
}

function ImageProcessWorkspace() {
  const { refresh: refreshQuota } = useAuth()
  const generation = useRef(0)
  const [source, setSource] = useState<Source | null>(null)
  const [entry, setEntry] = useState<Entry | null>(null)
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(0)
  const [more, setMore] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [exporting, setExporting] = useState(false)
  const [exportFormat, setExportFormat] = useState<'source' | Format>('source')
  const [exportEdge, setExportEdge] = useState('')
  const [exportQuality, setExportQuality] = useState(80)
  const [exportNamePattern, setExportNamePattern] = useState('')
  const [listError, setListError] = useState('')
  const [loading, setLoading] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [webp, setWebp] = useState(false)
  useEffect(() => {
    let active = true
    library.list(1, PAGE_SIZE).then(result => {
      if (!active) return
      // 列表返回前可能已经上传了新图，保留尚未出现在接口结果里的记录
      setEntries(prev => [...(prev ?? []).filter(p => !result.items.some(x => x.id === p.id)), ...result.items])
      setTotal(result.total)
      setPage(1)
    }).catch(e => {
      if (!active) return
      setEntries(prev => prev ?? [])
      setListError(`图片列表读取失败：${message(e)}`)
    })
    return () => { active = false }
  }, [])
  useEffect(() => { let alive = true; void supportsWebp().then(v => { if (alive) setWebp(v) }); return () => { alive = false; generation.current++ } }, [])
  useEffect(() => () => { if (source) URL.revokeObjectURL(source.url) }, [source])

  async function loadMore() {
    if (more) return
    setMore(true); setError('')
    try {
      const result = await library.list(page + 1, PAGE_SIZE)
      setEntries(prev => {
        const base = prev ?? []
        return [...base, ...result.items.filter(x => !base.some(p => p.id === x.id))]
      })
      setTotal(result.total)
      setPage(p => p + 1)
    } catch (e) { setError(`加载更多失败：${message(e)}`) }
    finally { setMore(false) }
  }

  async function upload(files: FileList | null) {
    if (!files?.length) return
    const token = ++generation.current
    const list = Array.from(files)
    setError(''); setProgress(''); setListError('')
    setLoading(true)
    const added: Entry[] = []
    let failed = 0
    let quotaNote = ''
    try {
      for (let i = 0; i < list.length; i++) {
        if (token !== generation.current) return
        setProgress(`正在读取 ${i + 1}/${list.length}…`)
        try {
          const next = await loadSource(list[i])
          if (token !== generation.current) { URL.revokeObjectURL(next.url); return }
          if (list.length === 1) {
            // 单张：保存后直接进入编辑页
            let record: Entry | null = null
            try {
              record = await library.add(next.file)
              added.push(record)
            } catch (e) {
              if (token === generation.current) setError(`原图未保存，仍可在本页处理和下载：${message(e)}`)
            }
            if (token === generation.current) { setSource(next); setEntry(record) }
            else URL.revokeObjectURL(next.url)
          } else {
            // 批量：只做格式校验和保存，留在图库
            URL.revokeObjectURL(next.url)
            added.push(await library.add(next.file))
          }
        } catch (e) {
          failed++
          // 配额超限要原样告诉用户，别混在「读取失败」里
          const text = message(e)
          if (text.includes('存储空间不足')) quotaNote = text
        }
      }
      if (added.length) {
        setEntries(prev => [...added, ...(prev ?? []).filter(p => !added.some(a => a.id === p.id))])
        setTotal(t => t + added.length)
        void refreshQuota()
      }
      if (quotaNote) setError(quotaNote)
      else if (failed) setError(`${failed} 张图片读取失败，已跳过。`)
    } finally {
      if (token === generation.current) { setLoading(false); setProgress('') }
    }
  }

  async function removeEntry(item: Entry) {
    if (!window.confirm(`删除「${item.filename}」及其全部生成历史？`)) return
    try {
      await library.remove(item)
      setEntries(prev => (prev ?? []).filter(p => p.id !== item.id))
      setTotal(t => Math.max(0, t - 1))
      void refreshQuota()
    } catch (e) { setError(`删除失败：${message(e)}`) }
  }

  async function removeSelected() {
    const items = (entries ?? []).filter(item => selected.has(item.id))
    if (!items.length) return
    if (!window.confirm(`删除选中的 ${items.length} 张图片及其生成历史？`)) return
    setLoading(true); setError('')
    const removed = new Set<number>()
    let failed = 0
    for (const item of items) {
      try {
        await library.remove(item)
        removed.add(item.id)
      } catch { failed++ }
    }
    setEntries(prev => (prev ?? []).filter(p => !removed.has(p.id)))
    setTotal(t => Math.max(0, t - removed.size))
    setSelected(new Set())
    if (!failed) setSelecting(false)
    setLoading(false)
    if (failed) setError(`${failed} 张删除失败，请重试。`)
  }

  async function exportSelected() {
    const items = (entries ?? []).filter(item => selected.has(item.id))
    if (!items.length || exporting) return
    setExporting(true); setError('')
    const files: Record<string, Uint8Array> = {}
    let failed = 0
    try {
      for (let i = 0; i < items.length; i++) {
        setProgress(`正在导出 ${i + 1}/${items.length}…`)
        try {
          const source = await loadSource(await library.open(items[i]))
          try {
            const edge = Number(exportEdge)
            const longEdge = Math.max(source.width, source.height)
            const scale = Number.isFinite(edge) && edge > 0 && longEdge > edge ? edge / longEdge : 1
            const width = Math.max(1, Math.round(source.width * scale))
            const height = Math.max(1, Math.round(source.height * scale))
            const format = exportFormat === 'source' ? source.format : exportFormat
            const { blob } = await processImage(source, {
              width, height, format, mode: 'quality',
              quality: Math.min(100, Math.max(1, exportQuality)), target: 0, background: '#ffffff',
            }, new AbortController().signal)
            const ext = formats[format].ext
            const base = source.file.name.replace(/\.[^.]+$/, '') || 'image'
            const pattern = exportNamePattern.trim()
            const index = String(i + 1).padStart(3, '0')
            const renamed = pattern
              ? safeFilename(pattern.replace(/\{name\}/g, base).replace(/\{index\}/g, index))
              : ''
            const name = renamed
              ? `${renamed}.${ext}`
              : scale === 1 && format === source.format
                ? source.file.name
                : `${base}-${width}x${height}.${ext}`
            files[uniqueName(name, files)] = new Uint8Array(await blob.arrayBuffer())
          } finally {
            URL.revokeObjectURL(source.url)
          }
        } catch { failed++ }
      }
      if (!Object.keys(files).length) throw new Error('没有可导出的图片。')
      const zip = zipSync(files, { level: 0 })
      const url = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }))
      const a = document.createElement('a')
      a.href = url
      a.download = `toolbox-images-${new Date().toISOString().slice(0, 10)}.zip`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
      if (failed) setError(`${failed} 张导出失败，其余已打包。`)
    } catch (e) {
      setError(`批量导出失败：${message(e)}`)
    } finally {
      setExporting(false); setProgress('')
    }
  }

  async function openEntry(item: Entry) {
    if (loading) return
    const token = ++generation.current
    setError('')
    setLoading(true)
    try {
      const next = await loadSource(await library.open(item))
      if (token !== generation.current) { URL.revokeObjectURL(next.url); return }
      setSource(next)
      setEntry(item)
    } catch (e) { if (token === generation.current) setError(message(e)) }
    finally { if (token === generation.current) setLoading(false) }
  }

  function back() {
    generation.current++
    setLoading(false)
    setSource(null)
    setEntry(null)
    setError('')
  }

  if (source) return <section className="image-tools"
    onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); void upload(e.dataTransfer.files) }}>
    <header className="it-edit-head">
      <div className="it-edit-actions">
        <button type="button" className="ghost-button" onClick={back}>← 我的图片</button>
        <label className="it-upload ghost-button">
          {loading ? '正在读取图片…' : '更换图片'}
          <input type="file" aria-label="更换图片" accept={accept} disabled={loading}
            onChange={e => { void upload(e.target.files); e.target.value = '' }} />
        </label>
      </div>
      <div className="it-edit-title">
        <h1 className="page__title">{entry?.filename ?? source.file.name}</h1>
        <p className="page__subtitle">{entry ? (isLocalMode ? '原图保存在当前浏览器' : '原图已保存到当前账号') : '原图未保存，只在当前页面可用'}，压缩和转换在浏览器内完成。</p>
      </div>
    </header>
    {error && <p className="it-error" role="alert">{error}</p>}
    <Fragment key={source.url}>
      <Editor source={source} webp={webp} entry={entry} onSaved={updated => {
        setEntry(current => current?.id === updated.id ? updated : current)
        setEntries(prev => (prev ?? []).map(p => p.id === updated.id ? updated : p))
      }} />
      {/* 老照片人脸增强暂不启用：需要 GFPGAN ONNX 推理进程，2G 内存机器上不部署。
          后端 FACE_AI_URL 为空时接口返回 503，入口一并隐藏。
      {!isLocalMode && <FaceTrial source={source} />}
      */}
    </Fragment>
  </section>

  return <section className="image-tools"
    onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); void upload(e.dataTransfer.files) }}>
    <div className="it-gallery-toolbar">
      <div className="it-head-actions">
        {entries?.length ? <button type="button" className="ghost-button" onClick={() => { setSelecting(v => !v); setSelected(new Set()) }}>{selecting ? '取消选择' : '选择'}</button> : null}
        <label className="it-upload primary-button">
          {loading ? (progress || '正在读取图片…') : '上传图片'}
          <input type="file" multiple aria-label="上传图片" accept={accept} disabled={loading}
            onChange={e => { void upload(e.target.files); e.target.value = '' }} />
        </label>
      </div>
    </div>
    {error && <p className="it-error" role="alert">{error}</p>}
    {listError && <p className="it-error" role="alert">{listError}</p>}
    {selecting && <div className="it-batch">
      <span>已选 {selected.size} 张</span>
      <button type="button" className="link-button" onClick={() => setSelected(new Set((entries ?? []).map(item => item.id)))}>全选</button>
      <button type="button" className="link-button link-button--danger" disabled={!selected.size}
        onClick={() => void removeSelected()}>删除选中</button>
    </div>}
    {selecting && selected.size > 0 && <div className="it-batch it-batch--export">
      <span>批量导出 {selected.size} 张</span>
      <label>格式<select value={exportFormat} onChange={e => setExportFormat(e.target.value as 'source' | Format)}>
        <option value="source">保持原格式</option>
        {formatKeys.filter(f => f !== 'webp' || webp).map(f => <option key={f} value={f}>{formats[f].label}</option>)}
      </select></label>
      <label>最大长边<input type="number" min="1" placeholder="原尺寸" value={exportEdge} onChange={e => setExportEdge(e.target.value)} /></label>
      <label>质量<input type="number" min="1" max="100" value={exportQuality} onChange={e => setExportQuality(Number(e.target.value))} /></label>
      <label title="可用 {name} 与 {index}，扩展名自动保留">命名模板
        <input value={exportNamePattern} placeholder="{name}-{index}" onChange={e => setExportNamePattern(e.target.value)} />
      </label>
      <button type="button" className="primary-button" disabled={exporting} onClick={() => void exportSelected()}>
        {exporting ? (progress || '导出中…') : '导出 ZIP'}
      </button>
    </div>}
    {entries === null ? <p className="it-hint">正在读取图片…</p>
      : entries.length ? <>
        <div className="it-gallery">
          {entries.map(item => <Card key={item.id} item={item} selecting={selecting} selected={selected.has(item.id)}
            onOpen={() => void openEntry(item)} onRemove={() => void removeEntry(item)}
            onToggle={() => setSelected(prev => {
              const next = new Set(prev)
              if (next.has(item.id)) next.delete(item.id)
              else next.add(item.id)
              return next
            })} />)}
        </div>
        {entries.length < total && <div className="it-more">
          <button type="button" className="ghost-button" disabled={more} onClick={() => void loadMore()}>
            {more ? '正在加载…' : `加载更多（${entries.length}/${total}）`}
          </button>
        </div>}
      </>
      : <label className="it-drop">
        <strong>{loading ? (progress || '正在读取图片…') : '上传第一张图片'}</strong>
        <span>静态 JPEG、PNG、WebP · 可多选，也可直接拖入页面</span>
        <input type="file" multiple aria-label="上传图片" accept={accept} disabled={loading}
          onChange={e => { void upload(e.target.files); e.target.value = '' }} />
      </label>}
  </section>
}
