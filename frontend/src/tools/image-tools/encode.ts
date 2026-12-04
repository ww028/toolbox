import { formats, signature, type Format, type Options, type Size } from './formats'

export async function matches(blob: Blob, format: Format) {
  return blob.type === formats[format].mime && signature(new Uint8Array(await blob.slice(0, 12).arrayBuffer())) === format
}

export function draw(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, image: CanvasImageSource, opts: Options, size: Size) {
  if (!formats[opts.format].alpha) {
    ctx.fillStyle = opts.background
    ctx.fillRect(0, 0, opts.width, opts.height)
  }
  ctx.imageSmoothingQuality = 'high'
  const rotate = opts.rotate ?? 0
  const quarter = rotate === 90 || rotate === 270
  const tw = quarter ? size.height : size.width
  const th = quarter ? size.width : size.height
  const crop = opts.crop ?? { x: 0, y: 0, width: 1, height: 1 }
  const sw = crop.width * tw, sh = crop.height * th
  ctx.save()
  // 输出画布 → 变换后图像坐标 → 裁剪原点，再按旋转/镜像绘制原图
  ctx.scale(opts.width / sw, opts.height / sh)
  ctx.translate(-crop.x * tw, -crop.y * th)
  ctx.translate(tw / 2, th / 2)
  // 先旋转，再按显示方向镜像，保证「水平/垂直镜像」始终对应屏幕方向
  ctx.scale(opts.flipX ? -1 : 1, opts.flipY ? -1 : 1)
  ctx.rotate(rotate * Math.PI / 180)
  ctx.drawImage(image, -size.width / 2, -size.height / 2, size.width, size.height)
  ctx.restore()
  drawWatermark(ctx, opts)
}

/** 水印用输出画布坐标绘制，避免被旋转、镜像和裁剪变换影响。 */
function drawWatermark(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, opts: Options) {
  const wm = opts.watermark
  if (!wm || !wm.text.trim()) return

  const fontSize = Math.max(10, Math.round(Math.min(opts.width, opts.height) * wm.size / 100))
  const pad = Math.round(Math.min(opts.width, opts.height) * .04)
  ctx.save()
  ctx.globalAlpha = wm.opacity
  ctx.fillStyle = wm.color
  ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`

  if (wm.position === 'tile') {
    ctx.translate(opts.width / 2, opts.height / 2)
    ctx.rotate(-Math.PI / 9)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const stepX = ctx.measureText(wm.text).width + fontSize * 4
    const stepY = fontSize * 5
    for (let y = -opts.height; y <= opts.height; y += stepY) {
      for (let x = -opts.width; x <= opts.width; x += stepX) ctx.fillText(wm.text, x, y)
    }
  } else {
    const positions = {
      tl: [pad, pad, 'left', 'top'],
      tc: [opts.width / 2, pad, 'center', 'top'],
      tr: [opts.width - pad, pad, 'right', 'top'],
      ml: [pad, opts.height / 2, 'left', 'middle'],
      mc: [opts.width / 2, opts.height / 2, 'center', 'middle'],
      mr: [opts.width - pad, opts.height / 2, 'right', 'middle'],
      bl: [pad, opts.height - pad, 'left', 'bottom'],
      bc: [opts.width / 2, opts.height - pad, 'center', 'bottom'],
      br: [opts.width - pad, opts.height - pad, 'right', 'bottom'],
    } as const
    const [x, y, align, baseline] = positions[wm.position]
    ctx.textAlign = align
    ctx.textBaseline = baseline
    ctx.fillText(wm.text, x, y)
  }

  ctx.restore()
}

export async function encode(opts: Options, write: (q: number) => Promise<Blob>, signal?: AbortSignal) {
  const attempt = async (q: number) => {
    signal?.throwIfAborted()
    const blob = await write(q / 100)
    if (!(await matches(blob, opts.format))) throw new Error(`此浏览器无法写出 ${formats[opts.format].label}。`)
    return blob
  }
  if (opts.mode !== 'target') return attempt(opts.quality)
  // Keep actual candidates: quality is a codec hint, not a byte-size guarantee.
  const highest = await attempt(100)
  if (highest.size <= opts.target) return highest
  let smallest = highest
  let best: Blob | undefined
  let lo = 0, hi = 99
  while (lo <= hi) {
    const q = Math.floor((lo + hi) / 2)
    const blob = await attempt(q)
    if (blob.size < smallest.size) smallest = blob
    if (blob.size <= opts.target) { best = blob; lo = q + 1 }
    else hi = q - 1
  }
  return best ?? smallest
}
