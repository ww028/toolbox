import { BASE, parseError } from '@/lib/api/client'
import { isLocalMode } from '@/lib/repo'
import { request, transaction } from '@/lib/repo/idb'
import type { Settings } from './settings'

export interface Entry { id: number; filename: string; size: number; revision: number; settings: Settings | null; thumb?: Blob; hasThumb?: boolean }
/** 一次「生成结果」的成品快照 */
export interface Version { id: number; filename: string; format: string; width: number; height: number; size: number; createdAt?: string | number }
interface VersionRecord extends Version { imageId: number }
export interface Page { items: Entry[]; total: number }

interface Library {
  list(page: number, pageSize: number): Promise<Page>
  add(file: File): Promise<Entry>
  open(entry: Entry): Promise<File>
  /** 可直接放进 <img> 的地址；本地版是 Object URL，由使用方负责释放 */
  preview(entry: Entry): Promise<string>
  /** 图库卡片用的缩略图地址；本地版是 Object URL，由使用方负责释放 */
  thumb(entry: Entry): Promise<string>
  remove(entry: Entry): Promise<void>
  save(entry: Entry, settings: Settings): Promise<void>
  versions(entry: Entry): Promise<Version[]>
  addVersion(entry: Entry, blob: Blob, info: { filename: string; width: number; height: number }): Promise<Version>
  removeVersion(entry: Entry, version: Version): Promise<void>
  /** 成品地址；本地版是 Object URL，由使用方负责释放 */
  versionUrl(entry: Entry, version: Version): Promise<string>
}

const THUMB_EDGE = 480

let db: Promise<IDBDatabase> | undefined
function openDB() {
  if (db) return db
  // 不带版本号打开：已有库保持原版本，避免升级被旧页面连接阻塞
  db = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('toolbox-image-library')
    req.onupgradeneeded = () => {
      const database = req.result
      if (!database.objectStoreNames.contains('entries')) database.createObjectStore('entries', { keyPath: 'id', autoIncrement: true })
      if (!database.objectStoreNames.contains('files')) database.createObjectStore('files')
    }
    req.onerror = () => reject(req.error ?? new Error('浏览器本地存储不可用'))
    req.onsuccess = () => {
      const database = req.result
      database.onversionchange = () => { database.close(); db = undefined }
      resolve(database)
    }
  }).catch(e => { db = undefined; throw e })
  return db
}

let versionDb: Promise<IDBDatabase> | undefined
function openVersionDB() {
  if (versionDb) return versionDb
  // 生成历史独立成库，不触碰原图库的版本结构
  versionDb = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('toolbox-image-versions', 1)
    req.onupgradeneeded = () => {
      const database = req.result
      database.createObjectStore('versions', { keyPath: 'id', autoIncrement: true }).createIndex('imageId', 'imageId')
      database.createObjectStore('files')
    }
    req.onerror = () => reject(req.error ?? new Error('浏览器本地存储不可用'))
    req.onsuccess = () => {
      const database = req.result
      database.onversionchange = () => { database.close(); versionDb = undefined }
      resolve(database)
    }
  }).catch(e => { versionDb = undefined; throw e })
  return versionDb
}

async function localFile(entry: Entry) {
  return transaction(await openDB(), ['files'], 'readonly', async tx => {
    const file = await request<File | undefined>(tx.objectStore('files').get(entry.id))
    if (!file) throw new Error('找不到原图')
    return file
  })
}

/** 本地缩略图：最长边 480 的 JPEG，减轻图库卡片解码和内存压力 */
async function makeThumb(file: File): Promise<Blob | undefined> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const edge = Math.max(image.naturalWidth, image.naturalHeight)
    const scale = Math.min(1, THUMB_EDGE / edge)
    const width = Math.max(1, Math.round(image.naturalWidth * scale))
    const height = Math.max(1, Math.round(image.naturalHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(image, 0, 0, width, height)
    return await new Promise<Blob | undefined>(resolve => canvas.toBlob(b => resolve(b ?? undefined), 'image/jpeg', .75))
  } catch {
    return undefined
  } finally {
    URL.revokeObjectURL(url)
  }
}

function formatOf(blob: Blob) {
  return blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpeg'
}

const local: Library = {
  async list(page, pageSize) {
    const all = await transaction(await openDB(), ['entries'], 'readonly', async tx =>
      (await request<Entry[]>(tx.objectStore('entries').getAll())).reverse())
    return { items: all.slice((page - 1) * pageSize, page * pageSize), total: all.length }
  },
  async add(file) {
    const thumb = await makeThumb(file)
    return transaction(await openDB(), ['entries', 'files'], 'readwrite', async tx => {
      const data = { filename: file.name, size: file.size, revision: 1, settings: null, thumb }
      const id = Number(await request(tx.objectStore('entries').add(data)))
      await request(tx.objectStore('files').add(file, id))
      return { ...data, id }
    })
  },
  open: localFile,
  async preview(entry) {
    return URL.createObjectURL(await localFile(entry))
  },
  async thumb(entry) {
    return entry.thumb ? URL.createObjectURL(entry.thumb) : URL.createObjectURL(await localFile(entry))
  },
  async remove(entry) {
    const vdb = await openVersionDB()
    await transaction(vdb, ['versions', 'files'], 'readwrite', async tx => {
      const rows = await request<VersionRecord[]>(tx.objectStore('versions').index('imageId').getAll(entry.id))
      for (const v of rows) {
        await request(tx.objectStore('files').delete(v.id))
        await request(tx.objectStore('versions').delete(v.id))
      }
    })
    await transaction(await openDB(), ['entries', 'files'], 'readwrite', async tx => {
      await request(tx.objectStore('entries').delete(entry.id))
      await request(tx.objectStore('files').delete(entry.id))
    })
  },
  async save(entry, settings) {
    await transaction(await openDB(), ['entries'], 'readwrite', async tx => {
      const store = tx.objectStore('entries')
      const current = await request<Entry | undefined>(store.get(entry.id))
      if (current?.revision !== entry.revision) throw new Error('图片已变更，请刷新后重新打开')
      await request(store.put({ ...current, settings, revision: current.revision + 1 }))
    })
  },
  async versions(entry) {
    const rows = await transaction(await openVersionDB(), ['versions'], 'readonly', async tx =>
      (await request<VersionRecord[]>(tx.objectStore('versions').index('imageId').getAll(entry.id))))
    return rows.sort((a, b) => b.id - a.id).map(({ imageId: _imageId, ...version }) => version)
  },
  async addVersion(entry, blob, info) {
    return transaction(await openVersionDB(), ['versions', 'files'], 'readwrite', async tx => {
      const data: Omit<VersionRecord, 'id'> = { imageId: entry.id, ...info, format: formatOf(blob), size: blob.size, createdAt: Date.now() }
      const id = Number(await request(tx.objectStore('versions').add(data)))
      await request(tx.objectStore('files').add(blob, id))
      const { imageId: _imageId, ...version } = { ...data, id }
      return version
    })
  },
  async removeVersion(_entry, version) {
    const vdb = await openVersionDB()
    await transaction(vdb, ['versions', 'files'], 'readwrite', async tx => {
      await request(tx.objectStore('files').delete(version.id))
      await request(tx.objectStore('versions').delete(version.id))
    })
  },
  async versionUrl(_entry, version) {
    const blob = await transaction(await openVersionDB(), ['files'], 'readonly', async tx =>
      request<Blob | undefined>(tx.objectStore('files').get(version.id)))
    if (!blob) throw new Error('找不到历史版本')
    return URL.createObjectURL(blob)
  },
}

async function http(path: string, init?: RequestInit) {
  const res = await fetch(`${BASE}/images${path}`, init)
  if (!res.ok) throw await parseError(res)
  return res
}

const server: Library = {
  list: async (page, pageSize) => (await http(`?${new URLSearchParams({ page: String(page), pageSize: String(pageSize) })}`)).json(),
  add: async file => (await http(`?${new URLSearchParams({ filename: file.name })}`, { method: 'POST', body: file })).json(),
  async open(entry) {
    const blob = await (await http(`/${entry.id}`)).blob()
    return new File([blob], entry.filename, { type: blob.type })
  },
  async preview(entry) {
    return `${BASE}/images/${entry.id}`
  },
  async thumb(entry) {
    return `${BASE}/images/${entry.id}/thumb`
  },
  async remove(entry) {
    await http(`/${entry.id}`, { method: 'DELETE' })
  },
  async save(entry, settings) {
    await http(`/${entry.id}/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision: entry.revision, settings }) })
  },
  versions: async entry => (await http(`/${entry.id}/versions`)).json(),
  async addVersion(entry, blob, info) {
    const query = new URLSearchParams({ filename: info.filename, width: String(info.width), height: String(info.height) })
    return (await http(`/${entry.id}/versions?${query}`, { method: 'POST', body: blob })).json()
  },
  async removeVersion(entry, version) {
    await http(`/${entry.id}/versions/${version.id}`, { method: 'DELETE' })
  },
  async versionUrl(entry, version) {
    return `${BASE}/images/${entry.id}/versions/${version.id}/raw`
  },
}
export const library = isLocalMode ? local : server
