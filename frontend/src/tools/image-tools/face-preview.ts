import type { Source } from './formats'

const endpoint = `${import.meta.env.VITE_API_BASE ?? '/api/v1'}/image-tools/face-preview`
interface Patch { number: number; x: number; y: number; w: number; h: number; detail: string }
interface ResponseData { width: number; height: number; detected: number; faces: Patch[] }
export interface Choice {
  number: number; x: number; y: number
  before: HTMLCanvasElement; after: HTMLCanvasElement
}

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    throw new Error(payload?.error?.message ?? '服务器未启用人脸增强，原图未改动。')
  }
  return response.json()
}
function canvas(width: number, height: number) {
  const el = document.createElement('canvas')
  el.width = width; el.height = height
  const ctx = el.getContext('2d')
  if (!ctx) throw new Error('设备内存不足，请先缩小图片。')
  ctx.imageSmoothingQuality = 'high'
  return ctx
}
async function image(url: string) {
  const im = new Image()
  im.src = url
  await im.decode()
  return im
}
export async function facePreview(source: Source, signal: AbortSignal) {
  const health = await json<{ ready: boolean; maxPixels: number }>(await fetch(endpoint, { signal, cache: 'no-store' }))
  if (!health.ready) throw new Error('模型尚未就绪，照片未发送。')
  if (source.width * source.height > health.maxPixels) throw new Error(`试用服务最多处理 ${health.maxPixels / 10000} 万像素，请先导出较小的副本。`)
  const data = await json<ResponseData>(await fetch(endpoint, { method: 'POST', signal,
    headers: { 'Content-Type': 'application/octet-stream' }, body: source.file }))
  if (data.width !== source.width || data.height !== source.height) throw new Error('服务端与原图方向不一致，已跳过增强。')
  const original = await image(source.url)
  const choices: Choice[] = []
  for (const p of data.faces) {
    signal.throwIfAborted()
    if (![p.x,p.y,p.w,p.h].every(Number.isSafeInteger) || p.w <= 0 || p.h <= 0 || p.x < 0 || p.y < 0 ||
      p.x+p.w > data.width || p.y+p.h > data.height) throw new Error('人脸位置无效，已保留原图。')
    const mask = await image(`data:image/png;base64,${p.detail}`)
    const width = 2*p.w, height = 2*p.h
    if (mask.naturalWidth !== width || mask.naturalHeight !== height) throw new Error('细节图尺寸不匹配。')
    const before = canvas(width, height), after = canvas(width, height)
    before.drawImage(original, -2*p.x, -2*p.y, 2*data.width, 2*data.height)
    after.drawImage(mask, 0, 0)
    const detail = after.getImageData(0, 0, width, height).data
    const base = before.getImageData(0, 0, width, height)
    for (let i = 0; i < detail.length; i += 4) {
      // Leave translucent pixels alone: premultiplied-alpha rounding can amplify a small change.
      if (base.data[i+3] !== 255) continue
      const delta = Math.max(-8, Math.min(8, detail[i] - 128))
      for (let c=0; c<3; c++) base.data[i+c] += delta
    }
    after.putImageData(base, 0, 0)
    choices.push({ number: p.number, x: 2*p.x, y: 2*p.y, before: before.canvas, after: after.canvas })
  }
  return { choices, detected: data.detected }
}

export async function exportFaces(source: Source, choices: Choice[]) {
  const ctx = canvas(2*source.width, 2*source.height)
  try {
    ctx.drawImage(await image(source.url), 0, 0, ctx.canvas.width, ctx.canvas.height)
    // Each patch is independently derived from the original; overlaps never add twice.
    for (const c of choices) ctx.putImageData(c.after.getContext('2d')!.getImageData(0, 0, c.after.width, c.after.height), c.x, c.y)
    return await new Promise<Blob>((resolve, reject) => ctx.canvas.toBlob(b => b ? resolve(b) : reject(new Error('导出失败')), 'image/png'))
  } finally { ctx.canvas.width = ctx.canvas.height = 0 }
}
