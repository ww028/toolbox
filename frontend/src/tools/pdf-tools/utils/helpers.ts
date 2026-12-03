import { zipSync } from 'fflate'
import { downloadBlob } from '@/lib/download'

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function parsePageRange(input: string, max: number): { pages: number[] } | { error: string } {
  const normalized = input.replace(/[，、]/g, ',').replace(/\s+/g, '')
  if (!normalized) return { error: '请输入页码或范围，例如 1-3,5' }

  const pages: number[] = []
  const seen = new Set<number>()

  for (const part of normalized.split(',')) {
    if (!part) return { error: '页码范围里有空段' }
    const matched = /^(\d+)(?:-(\d+))?$/.exec(part)
    if (!matched) return { error: `无法识别「${part}」，请用 1-3,5 这样的格式` }
    const start = Number(matched[1])
    const end = matched[2] ? Number(matched[2]) : start
    if (start < 1 || end < 1 || start > max || end > max) {
      return { error: `页码需在 1-${max} 之间` }
    }
    if (start > end) return { error: `范围「${part}」的起始页大于结束页` }
    for (let page = start; page <= end; page += 1) {
      if (!seen.has(page)) {
        seen.add(page)
        pages.push(page)
      }
    }
  }

  return { pages }
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function isEncryptedError(error: unknown): boolean {
  const name = typeof error === 'object' && error !== null && 'name' in error ? String(error.name) : ''
  return name === 'PasswordException' || /encrypted|password/i.test(errorText(error))
}

export function isDamagedPdfError(error: unknown): boolean {
  const name = typeof error === 'object' && error !== null && 'name' in error ? String(error.name) : ''
  return name === 'InvalidPDFException' || /invalid pdf|结构|损坏/i.test(errorText(error))
}

export async function readFile(file: File): Promise<ArrayBuffer> {
  return file.arrayBuffer()
}

export function downloadBytes(bytes: Uint8Array, filename: string, mime: string): void {
  const copy = new Uint8Array(bytes)
  downloadBlob(new Blob([copy.buffer as ArrayBuffer], { type: mime }), filename)
}

export function zipFiles(files: Record<string, Uint8Array>): Uint8Array {
  return zipSync(files, { level: 6 })
}

export async function blobToBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer())
}

export function padPageNumber(page: number, total: number): string {
  const width = Math.max(3, String(total).length)
  return String(page).padStart(width, '0')
}

export function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
}

export function isImageFile(file: File): boolean {
  return /^image\/(jpeg|png|webp)$/.test(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name)
}
