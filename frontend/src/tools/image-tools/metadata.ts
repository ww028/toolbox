import exifr from 'exifr'
import type { Format } from './formats'

export interface ExifInfo {
  label: string
  value: string
}

const ORIENTATION: Record<number, string> = {
  1: '正常',
  3: '旋转 180°',
  6: '顺时针 90°',
  8: '逆时针 90°',
  2: '水平镜像',
  4: '垂直镜像',
  5: '镜像后顺时针 90°',
  7: '镜像后逆时针 90°',
}

function formatDate(value: unknown): string {
  if (value instanceof Date) return value.toLocaleString('zh-CN', { hour12: false })
  return String(value)
}

export async function readExif(file: File): Promise<ExifInfo[]> {
  let data: Record<string, unknown> | undefined
  try {
    data = (await exifr.parse(file, {
      gps: true,
      translateValues: true,
      reviveValues: true,
    })) as Record<string, unknown> | undefined
  } catch {
    return []
  }
  if (!data) return []

  const info: ExifInfo[] = []
  const add = (label: string, value: unknown) => {
    if (value === undefined || value === null || value === '') return
    info.push({ label, value: String(value) })
  }

  add('相机品牌', data.Make)
  add('相机型号', data.Model)
  add('镜头', data.LensModel)
  add('拍摄时间', data.DateTimeOriginal ? formatDate(data.DateTimeOriginal) : data.CreateDate ? formatDate(data.CreateDate) : '')
  add('软件', data.Software)
  add('作者', data.Artist)
  add('版权', data.Copyright)
  if (typeof data.ExposureTime === 'number') {
    add('快门', data.ExposureTime < 1 ? `1/${Math.round(1 / data.ExposureTime)} s` : `${data.ExposureTime} s`)
  }
  if (typeof data.FNumber === 'number') add('光圈', `f/${data.FNumber}`)
  if (typeof data.ISO === 'number') add('ISO', `ISO ${data.ISO}`)
  if (typeof data.FocalLength === 'number') add('焦距', `${Math.round(data.FocalLength)} mm`)
  if (typeof data.Orientation === 'number') add('方向', ORIENTATION[data.Orientation] ?? `值 ${data.Orientation}`)
  if (typeof data.latitude === 'number' && typeof data.longitude === 'number') {
    add('GPS', `${data.latitude.toFixed(6)}, ${data.longitude.toFixed(6)}`)
  }

  return info
}

function stripJpeg(buffer: ArrayBuffer): Blob {
  const src = new Uint8Array(buffer)
  if (!(src[0] === 0xff && src[1] === 0xd8)) return new Blob([buffer], { type: 'image/jpeg' })

  const parts: BlobPart[] = [src.slice(0, 2).buffer as ArrayBuffer]
  let p = 2
  let reachedSos = false

  while (p + 1 < src.length) {
    if (src[p] !== 0xff) break
    const marker = src[p + 1]
    if (marker === 0xff) {
      p += 1
      continue
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(src.slice(p, p + 2).buffer as ArrayBuffer)
      p += 2
      continue
    }
    if (marker === 0xda) {
      parts.push(src.slice(p).buffer as ArrayBuffer)
      reachedSos = true
      p = src.length
      break
    }
    if (p + 4 > src.length) break
    const length = (src[p + 2] << 8) | src[p + 3]
    if (length < 2 || p + 2 + length > src.length) break
    const skip = marker === 0xe1 || marker === 0xe2 || marker === 0xed || marker === 0xfe
    if (!skip) parts.push(src.slice(p, p + 2 + length).buffer as ArrayBuffer)
    p += 2 + length
  }

  if (!reachedSos && p < src.length) parts.push(src.slice(p).buffer as ArrayBuffer)
  return new Blob(parts, { type: 'image/jpeg' })
}

function stripPng(buffer: ArrayBuffer): Blob {
  const src = new Uint8Array(buffer)
  const parts: BlobPart[] = [src.slice(0, 8).buffer as ArrayBuffer]
  let p = 8

  while (p + 12 <= src.length) {
    const view = new DataView(src.buffer, src.byteOffset + p, 8)
    const length = view.getUint32(0)
    const type = String.fromCharCode(...src.subarray(p + 4, p + 8))
    const total = 12 + length
    if (p + total > src.length) break
    if (!['tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME'].includes(type)) {
      parts.push(src.slice(p, p + total).buffer as ArrayBuffer)
    }
    p += total
    if (type === 'IEND') break
  }

  if (p < src.length) parts.push(src.slice(p).buffer as ArrayBuffer)
  return new Blob(parts, { type: 'image/png' })
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

function stripWebp(buffer: ArrayBuffer): Blob {
  const src = new Uint8Array(buffer)
  if (
    String.fromCharCode(...src.subarray(0, 4)) !== 'RIFF' ||
    String.fromCharCode(...src.subarray(8, 12)) !== 'WEBP'
  ) {
    return new Blob([buffer], { type: 'image/webp' })
  }

  const chunks: Uint8Array[] = []
  let p = 12
  while (p + 8 <= src.length) {
    const type = String.fromCharCode(...src.subarray(p, p + 4))
    const size = new DataView(src.buffer, src.byteOffset + p + 4, 4).getUint32(0, true)
    const total = 8 + size + (size % 2)
    if (p + total > src.length) break
    if (type !== 'EXIF' && type !== 'XMP ') {
      const chunk = src.slice(p, p + total)
      if (type === 'VP8X' && size >= 1) {
        // VP8X 标志位：EXIF = 0x08，XMP = 0x04
        chunk[8] &= ~0x0c
      }
      chunks.push(chunk)
    }
    p += total
  }

  const body = concat(chunks)
  const out = new Uint8Array(12 + body.length)
  out.set([0x52, 0x49, 0x46, 0x46], 0)
  new DataView(out.buffer).setUint32(4, body.length + 4, true)
  out.set([0x57, 0x45, 0x42, 0x50], 8)
  out.set(body, 12)
  return new Blob([out.buffer], { type: 'image/webp' })
}

export async function stripMetadata(file: File, format: Format): Promise<Blob> {
  const buffer = await file.arrayBuffer()
  if (format === 'jpeg') return stripJpeg(buffer)
  if (format === 'png') return stripPng(buffer)
  return stripWebp(buffer)
}
