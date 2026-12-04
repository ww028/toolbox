export const formats = {
  jpeg: { label: 'JPEG', mime: 'image/jpeg', ext: 'jpg', quality: true, alpha: false },
  png: { label: 'PNG', mime: 'image/png', ext: 'png', quality: false, alpha: true },
  webp: { label: 'WebP', mime: 'image/webp', ext: 'webp', quality: true, alpha: true },
} as const
export type Format = keyof typeof formats
export const formatKeys = Object.keys(formats) as Format[]
export interface Size { width: number; height: number }
export interface Source extends Size { file: File; format: Format; url: string }
/** 归一化裁剪区域，坐标和宽高都相对原图（0-1） */
export interface Crop { x: number; y: number; width: number; height: number }
export type WatermarkPosition = 'tl' | 'tc' | 'tr' | 'ml' | 'mc' | 'mr' | 'bl' | 'bc' | 'br' | 'tile'
export interface Watermark {
  text: string
  /** 0–1 */
  opacity: number
  /** 占输出短边的百分比，2–12 */
  size: number
  color: string
  position: WatermarkPosition
}
export interface Options extends Size {
  format: Format
  mode: 'none' | 'quality' | 'target'
  quality: number
  target: number
  background: string
  /** 顺时针旋转角度 */
  rotate?: 0 | 90 | 180 | 270
  flipX?: boolean
  flipY?: boolean
  /** 指定后只绘制该区域，再缩放到输出尺寸，不拉伸整图；坐标基于旋转/镜像后的图像 */
  crop?: Crop
  watermark?: Watermark
}
export const animationError = '暂不支持动画，请选择静态 JPEG、PNG 或 WebP。'
const corrupt = () => new Error('图片数据不完整或已损坏。')
const tag = (b: Uint8Array, p: number, n = 4) => String.fromCharCode(...b.subarray(p, p + n))
export function signature(b: Uint8Array): Format | undefined {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  if (b[0] === 137 && tag(b, 1, 7) === 'PNG\r\n\x1a\n') return 'png'
  if (tag(b, 0) === 'RIFF' && tag(b, 8) === 'WEBP') return 'webp'
}

// Skip compressed pixel payloads by chunk length. Only headers are read before decode.
export async function inspect(file: Blob): Promise<Size & { format: Format }> {
  const read = async (p: number, n: number) => new Uint8Array(await file.slice(p, p + n).arrayBuffer())
  const b = await read(0, 32)
  const format = signature(b)
  if (!format) {
    if (tag(b, 0, 3) === 'GIF') throw new Error('暂不支持 GIF。' + animationError)
    throw new Error('不支持此文件的实际格式，请选择静态 JPEG、PNG 或 WebP。')
  }
  if (format === 'jpeg') {
    let p = 2
    while (p < file.size) {
      const h = await read(p, 10)
      if (h[0] !== 255) break
      const marker = h[1]
      if (marker === 255) { p++; continue }
      const len = h[2] * 256 + h[3]
      if (len < 2 || p + 2 + len > file.size || marker === 0xda) break
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (len < 8) break
        return { format, height: h[5] * 256 + h[6], width: h[7] * 256 + h[8] }
      }
      p += 2 + len
    }
  } else {
    let p = format === 'png' ? 8 : 12
    let size: Size | undefined
    while (p + 8 <= file.size) {
      const h = await read(p, 20)
      const view = new DataView(h.buffer)
      const png = format === 'png'
      const len = view.getUint32(png ? 0 : 4, !png)
      const type = tag(h, png ? 4 : 0)
      const next = p + 8 + len + (png ? 4 : len % 2)
      if (next > file.size) break
      if (type === 'acTL' || type === 'ANIM' || type === 'ANMF' || (type === 'VP8X' && (h[8] & 2))) throw new Error(animationError)
      if (png && type === 'IHDR' && len === 13) size = { width: view.getUint32(8), height: view.getUint32(12) }
      if (png && type === 'IDAT' && size) return { format, ...size }
      if (!png && type === 'VP8X' && len >= 10) {
        const u24 = (i: number) => h[i] + 256 * h[i + 1] + 65536 * h[i + 2]
        size = { width: u24(12) + 1, height: u24(15) + 1 }
      }
      if (!png && type === 'VP8 ' && len >= 10)
        return { format, ...(size ?? { width: view.getUint16(14, true) & 16383, height: view.getUint16(16, true) & 16383 }) }
      if (!png && type === 'VP8L' && len >= 5) {
        const bits = view.getUint32(9, true)
        return { format, ...(size ?? { width: (bits & 16383) + 1, height: ((bits >>> 14) & 16383) + 1 }) }
      }
      p = next
    }
  }
  throw corrupt()
}

// Decode, preview and canvas may coexist. Use a fraction of reported device RAM,
// with a conservative working-set budget when the browser hides that information.
export function checkPixels(size: Size, source?: Size) {
  const pixels = (v: Size) => v.width * v.height
  if (![size.width, size.height].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error('宽和高必须是正整数。')
  const ram = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4
  const budget = Math.min(ram, 8) * 1024 ** 3 / 8
  if ((pixels(size) + 2 * pixels(source ?? size)) * 4 > budget) throw new Error('像素尺寸超过当前设备的处理预算，请使用较小尺寸。')
}

export async function loadSource(file: File): Promise<Source> {
  const info = await inspect(file)
  checkPixels(info)
  const url = URL.createObjectURL(file.slice(0, file.size, formats[info.format].mime))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return { file, format: info.format, url, width: image.naturalWidth, height: image.naturalHeight }
  } catch {
    URL.revokeObjectURL(url)
    throw corrupt()
  }
}
