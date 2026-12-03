import { unzipSync, zipSync } from 'fflate'

export const MAX_ZIP_BYTES = 200 * 1024 * 1024
export const MAX_UNZIPPED_BYTES = 500 * 1024 * 1024
export const MAX_ENTRY_BYTES = 50 * 1024 * 1024
export const MAX_ENTRIES = 5000

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function safeEntryName(name: string): string {
  return name
    .replace(/\\/g, '/')
    .split('/')
    .filter((segment) => segment && segment !== '.' && segment !== '..')
    .join('/')
}

export function baseName(name: string): string {
  const clean = safeEntryName(name)
  return clean.split('/').pop() || 'download'
}

export function uniqueEntryName(name: string, used: Set<string>): string {
  let candidate = safeEntryName(name) || 'file'
  if (!used.has(candidate)) {
    used.add(candidate)
    return candidate
  }

  const dot = candidate.lastIndexOf('.')
  const base = dot > 0 ? candidate.slice(0, dot) : candidate
  const extension = dot > 0 ? candidate.slice(dot) : ''
  let index = 2
  while (used.has(`${base} (${index})${extension}`)) index += 1
  candidate = `${base} (${index})${extension}`
  used.add(candidate)
  return candidate
}

export type CompressionLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9

export function createZip(
  entries: Array<{ name: string; data: Uint8Array }>,
  level: CompressionLevel,
): Uint8Array {
  const files: Record<string, Uint8Array> = {}
  for (const entry of entries) files[entry.name] = entry.data
  return zipSync(files, { level })
}

export interface ZipEntry {
  name: string
  size: number
  data: Uint8Array
}

export interface ZipReadResult {
  entries: ZipEntry[]
  skipped: number
  totalSize: number
  error?: string
}

export function readZip(bytes: Uint8Array): ZipReadResult {
  let skipped = 0
  let count = 0
  let raw: Record<string, Uint8Array>

  try {
    raw = unzipSync(bytes, {
      filter: (file) => {
        if (file.name.endsWith('/')) return false
        if (file.originalSize > MAX_ENTRY_BYTES || count >= MAX_ENTRIES) {
          skipped += 1
          return false
        }
        count += 1
        return true
      },
    })
  } catch {
    return { entries: [], skipped: 0, totalSize: 0, error: '不是有效的 ZIP 文件' }
  }

  const used = new Set<string>()
  const entries: ZipEntry[] = []
  let totalSize = 0

  for (const [name, data] of Object.entries(raw)) {
    const safe = safeEntryName(name)
    if (!safe) {
      skipped += 1
      continue
    }
    entries.push({
      name: uniqueEntryName(safe, used),
      size: data.length,
      data,
    })
    totalSize += data.length
  }

  if (totalSize > MAX_UNZIPPED_BYTES) {
    return {
      entries: [],
      skipped,
      totalSize,
      error: `解压后超过 ${formatBytes(MAX_UNZIPPED_BYTES)}，已停止处理`,
    }
  }

  return { entries, skipped, totalSize }
}
