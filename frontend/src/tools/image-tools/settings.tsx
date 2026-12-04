import { formats, formatKeys, type Crop, type Format, type Options, type Size, type Source, type Watermark, type WatermarkPosition } from './formats'

const DEFAULT_QUALITY = 80

const FORMAT_NOTES: Record<Format, string> = {
  jpeg: '有损压缩，体积小、兼容性最好；不支持透明，透明区域会填充底色。',
  png: '无损压缩，支持透明；体积通常比 JPEG、WebP 大。',
  webp: '体积通常比 JPEG、PNG 更小，支持透明；很旧的浏览器可能打不开。',
}

export interface Settings {
  format: Format | 'source'
  custom: boolean
  locked: boolean
  width: string
  height: string
  mode: Options['mode']
  quality: number
  kb: string
  background: string
  /** 顺时针旋转角度 */
  rotate: 0 | 90 | 180 | 270
  flipX: boolean
  flipY: boolean
  /** 手动拖动过的裁剪区域；为空时按目标比例居中取最大可用区域 */
  crop: Crop | null
  watermark: Watermark | null
}
export function defaults(s: Source): Settings {
  return { format: 'source', custom: false, locked: true, width: String(s.width), height: String(s.height),
    mode: 'none', quality: DEFAULT_QUALITY, kb: '500', background: '#ffffff',
    rotate: 0, flipX: false, flipY: false, crop: null, watermark: null }
}

const POSITIONS: Array<[WatermarkPosition, string]> = [
  ['tl', '左上'], ['tc', '上中'], ['tr', '右上'],
  ['ml', '左中'], ['mc', '居中'], ['mr', '右中'],
  ['bl', '左下'], ['bc', '下中'], ['br', '右下'], ['tile', '平铺'],
]

export const defaultWatermark: Watermark = {
  text: '仅供内部使用', opacity: .35, size: 5, color: '#ffffff', position: 'br',
}

/** 旋转后的图像尺寸：90° / 270° 宽高互换 */
export function displaySize(s: Size, rotate: Settings['rotate']): Size {
  return rotate % 180 === 90 ? { width: s.height, height: s.width } : { width: s.width, height: s.height }
}

/**
 * 自定义宽高且未锁比例时，按目标比例算出图像上的最大可用裁剪框。
 * 框的比例始终等于输出比例，因此成品只裁剪、不拉伸。
 */
export function cropFor(size: Size, v: Settings): Crop | null {
  if (!v.custom || v.locked) return null
  const width = Number(v.width), height = Number(v.height)
  if (!(width > 0) || !(height > 0)) return null
  const ratio = width / height
  const imageRatio = size.width / size.height
  if (Math.abs(ratio - imageRatio) < 1e-4) return null
  let w = 1, h = 1
  if (ratio > imageRatio) h = imageRatio / ratio
  else w = ratio / imageRatio
  const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max)
  const saved = v.crop
  // 复用手动缩放过的框：比较像素比例，归一化比例会受原图宽高影响
  if (saved && saved.width > 0 && saved.height > 0) {
    const savedRatio = (saved.width * size.width) / (saved.height * size.height)
    if (Math.abs(savedRatio - ratio) < 1e-3) {
      const width = Math.min(saved.width, w)
      const height = width * size.width / (ratio * size.height)
      if (height <= h + 1e-4) {
        return { x: clamp(saved.x, 0, 1 - width), y: clamp(saved.y, 0, 1 - height), width, height }
      }
    }
  }
  return { x: (1 - w) / 2, y: (1 - h) / 2, width: w, height: h }
}

export function options(s: Source, v: Settings): Options {
  const format = v.format === 'source' ? s.format : v.format
  const mode = formats[format].quality ? v.mode : 'none'
  const target = Math.floor(Number(v.kb) * 1000)
  if (mode === 'target' && (!Number.isSafeInteger(target) || target < 1)) throw new Error('请输入大于零的目标体积（KB）。')
  const dim = displaySize(s, v.rotate)
  return { width: v.custom ? Number(v.width) : dim.width, height: v.custom ? Number(v.height) : dim.height,
    format, mode, quality: mode === 'quality' ? v.quality : DEFAULT_QUALITY, target, background: v.background,
    rotate: v.rotate, flipX: v.flipX, flipY: v.flipY, crop: cropFor(dim, v) ?? undefined,
    watermark: v.watermark?.text.trim() ? v.watermark : undefined }
}
interface Props { source: Source; value: Settings; webp: boolean; change: (v: Settings) => void }
export function OutputSettings({ source, value: v, webp, change }: Props) {
  const patch = (p: Partial<Settings>) => change({ ...v, ...p })
  const format = v.format === 'source' ? source.format : v.format
  const dim = displaySize(source, v.rotate)
  const resize = (key: 'width' | 'height', text: string) => {
    const other = key === 'width' ? 'height' : 'width'
    const n = Number(text)
    patch({ [key]: text, crop: null, ...(v.locked && Number.isSafeInteger(n) && n > 0
      ? { [other]: String(Math.max(1, Math.round(n * dim[other] / dim[key]))) } : {}) })
  }
  const rotateBy = (delta: 90 | -90) => {
    const rotate = (((v.rotate + delta) % 360 + 360) % 360) as Settings['rotate']
    // 自定义画布跟随方向交换宽高，保持原尺寸时由 displaySize 自动计算
    change({ ...v, rotate, crop: null, ...(v.custom ? { width: v.height, height: v.width } : {}) })
  }
  return <>
    <div className="it-field"><span>输出格式</span>
      <div className="it-choices" role="group" aria-label="输出格式">
        <button type="button" aria-pressed={v.format === 'source'} title={`保持原格式（${formats[source.format].label}）`}
          onClick={() => patch({ format: 'source' })}>原格式</button>
        {formatKeys.filter(f => f !== 'webp' || webp).map(f =>
          <button type="button" key={f} aria-pressed={v.format === f} onClick={() => patch({ format: f })}>{formats[f].label}</button>)}
      </div>
      <small>{v.format === 'source' ? `保持原图格式（${formats[source.format].label}），不做格式转换。` : FORMAT_NOTES[format]}</small>
    </div>
    {format === 'jpeg' && formats[source.format].alpha && <label className="it-inline">透明区域底色<input type="color" value={v.background} onChange={e => patch({ background: e.target.value })} /></label>}
    <div className="it-field"><span>旋转与镜像</span>
      <div className="it-choices" role="group" aria-label="旋转与镜像">
        <button type="button" onClick={() => rotateBy(-90)}>↺ 左转</button>
        <button type="button" onClick={() => rotateBy(90)}>↻ 右转</button>
        <button type="button" aria-pressed={v.flipX} onClick={() => patch({ flipX: !v.flipX })}>水平镜像</button>
        <button type="button" aria-pressed={v.flipY} onClick={() => patch({ flipY: !v.flipY })}>垂直镜像</button>
      </div>
      {(v.rotate !== 0 || v.flipX || v.flipY) && <small>当前：顺时针 {v.rotate}°{v.flipX ? ' · 水平镜像' : ''}{v.flipY ? ' · 垂直镜像' : ''}</small>}
    </div>
    <div className="it-field"><span>文字水印</span>
      <label className="it-inline"><input type="checkbox" checked={Boolean(v.watermark)}
        onChange={e => patch({ watermark: e.target.checked ? { ...defaultWatermark } : null })} />添加文字水印</label>
    </div>
    {v.watermark && (() => {
      const wm = v.watermark
      return <>
        <label>水印文字<input value={wm.text} onChange={e => patch({ watermark: { ...wm, text: e.target.value } })} /></label>
        <div className="it-choices" role="group" aria-label="水印位置">
          {POSITIONS.map(([key, label]) => <button key={key} type="button" aria-pressed={wm.position === key}
            onClick={() => patch({ watermark: { ...wm, position: key } })}>{label}</button>)}
        </div>
        <label>不透明度 · {Math.round(wm.opacity * 100)}%<input type="range" min="10" max="90" value={Math.round(wm.opacity * 100)}
          onChange={e => patch({ watermark: { ...wm, opacity: Number(e.target.value) / 100 } })} /></label>
        <label>字号 · {wm.size}%<input type="range" min="2" max="12" value={wm.size}
          onChange={e => patch({ watermark: { ...wm, size: Number(e.target.value) } })} /></label>
        <label className="it-inline">颜色<input type="color" value={wm.color}
          onChange={e => patch({ watermark: { ...wm, color: e.target.value } })} /></label>
      </>
    })()}
    <div className="it-field"><span>输出尺寸</span>
      <div className="it-choices" role="group" aria-label="输出尺寸">
        <button type="button" aria-pressed={!v.custom} onClick={() => patch({ custom: false, crop: null })}>保持原尺寸</button>
        <button type="button" aria-pressed={v.custom} onClick={() => patch({ custom: true, crop: null })}>自定义像素</button>
      </div>
    </div>
    {v.custom && <>
      <div className="it-dimensions">{(['width', 'height'] as const).map((k, i) => <label key={k}>{i ? '高度' : '宽度'}（px）
        <input type="number" min="1" step="1" value={v[k]} onChange={e => resize(k, e.target.value)} /></label>)}</div>
      <label className="it-inline"><input type="checkbox" checked={v.locked} onChange={e => {
        const locked = e.target.checked
        patch({ locked, crop: null, ...(locked && Number(v.width) > 0 ? { height: String(Math.max(1, Math.round(Number(v.width) * dim.height / dim.width))) } : {}) })
      }} />锁定原图比例</label>
      {!v.locked && <small>{cropFor(dim, v) ? '输出比例与原图不同，请在预览中拖动框选保留区域，成品不会拉伸。' : '可分别指定宽高；比例与原图一致时整图输出。'}</small>}
    </>}
    {formats[format].quality ? <>
      <div className="it-field"><span>压缩方式</span>
        <div className="it-choices" role="group" aria-label="压缩方式">
          <button type="button" aria-pressed={v.mode === 'none'} onClick={() => patch({ mode: 'none' })}>默认质量</button>
          <button type="button" aria-pressed={v.mode === 'quality'} onClick={() => patch({ mode: 'quality' })}>按质量</button>
          <button type="button" aria-pressed={v.mode === 'target'} onClick={() => patch({ mode: 'target' })}>目标体积</button>
        </div>
      </div>
      {v.mode === 'none' && <small>重新编码时使用质量 {DEFAULT_QUALITY}/100；格式和尺寸未变时直接使用原文件。</small>}
      {v.mode === 'quality' && <label>编码质量 · {v.quality} / 100<input type="range" min="0" max="100" value={v.quality} onChange={e => patch({ quality: Number(e.target.value) })} /></label>}
      {v.mode === 'target' && <label>目标上限（KB）<input type="number" min=".001" step="any" value={v.kb} onChange={e => patch({ kb: e.target.value })} /><small>1 KB = 1000 字节，保持输出尺寸不变。</small></label>}
    </> : <small>PNG 使用无损编码。可缩小尺寸，或转为 JPEG / WebP 调节体积。</small>}
  </>
}
