import { zipSync } from 'fflate'

export interface ComposeImage {
  id: string
  file: File
  url: string
  image: HTMLImageElement
  width: number
  height: number
}

export type Direction = 'vertical' | 'horizontal'

const MAX_IMAGES = 20
const MAX_PIXELS = 80_000_000
const MAX_SIDE = 16_000

export async function loadComposeImage(file: File): Promise<ComposeImage> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
    throw new Error('仅支持 JPEG、PNG、WebP')
  }
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (image.naturalWidth * image.naturalHeight > MAX_PIXELS) {
      throw new Error('图片像素过大，请先压缩后再拼接')
    }
    return {
      id: crypto.randomUUID(),
      file,
      url,
      image,
      width: image.naturalWidth,
      height: image.naturalHeight,
    }
  } catch (error) {
    URL.revokeObjectURL(url)
    throw error
  }
}

export function ensureImageCount(count: number): void {
  if (count > MAX_IMAGES) throw new Error(`一次最多拼接 ${MAX_IMAGES} 张图片`)
}

function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/png'): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('生成图片失败'))),
      type,
    )
  })
}

export interface LongImageResult {
  blob: Blob
  width: number
  height: number
}

export async function composeLongImage(
  images: ComposeImage[],
  direction: Direction,
  target: number,
  gap: number,
  background: string,
): Promise<LongImageResult> {
  if (images.length === 0) throw new Error('至少选择一张图片')
  ensureImageCount(images.length)
  if (!(target > 0) || !Number.isSafeInteger(target)) throw new Error('目标边长必须是正整数')

  const scaled = images.map((item) => {
    if (direction === 'vertical') {
      return {
        item,
        width: target,
        height: Math.max(1, Math.round(item.height * target / item.width)),
      }
    }
    return {
      item,
      width: Math.max(1, Math.round(item.width * target / item.height)),
      height: target,
    }
  })

  const width = direction === 'vertical'
    ? target
    : scaled.reduce((sum, item) => sum + item.width, 0) + gap * (scaled.length - 1)
  const height = direction === 'vertical'
    ? scaled.reduce((sum, item) => sum + item.height, 0) + gap * (scaled.length - 1)
    : target

  if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) {
    throw new Error('拼接后的像素过大，请降低目标边长或减少图片')
  }

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建画布')
  ctx.fillStyle = background
  ctx.fillRect(0, 0, width, height)
  ctx.imageSmoothingQuality = 'high'

  let offset = 0
  for (const item of scaled) {
    const dx = direction === 'vertical' ? 0 : offset
    const dy = direction === 'vertical' ? offset : 0
    ctx.drawImage(
      item.item.image,
      0, 0, item.item.width, item.item.height,
      dx, dy, item.width, item.height,
    )
    offset += (direction === 'vertical' ? item.height : item.width) + gap
  }

  const blob = await canvasToBlob(canvas)
  canvas.width = canvas.height = 0
  return { blob, width, height }
}

export interface GridTile {
  name: string
  blob: Blob
  width: number
  height: number
}

function divide(size: number, parts: number): Array<{ start: number; size: number }> {
  return Array.from({ length: parts }, (_, index) => {
    const start = Math.round(index * size / parts)
    const end = index === parts - 1 ? size : Math.round((index + 1) * size / parts)
    return { start, size: end - start }
  })
}

/**
 * 按行分布把一张图切成 2–9 张：每行高度等分，行内按该行张数等宽切分，
 * 最后一行/列吸收余数像素。counts 与多图拼图的方案一致，例如 [3,2]。
 */
export async function splitGrid(image: ComposeImage, counts: number[]): Promise<GridTile[]> {
  if (counts.length === 0 || counts.some((count) => count <= 0 || !Number.isInteger(count))) {
    throw new Error('切图方案不正确')
  }
  const total = counts.reduce((sum, count) => sum + count, 0)
  if (total < 2 || total > 9) throw new Error('切图份数需要在 2–9 张之间')

  const rows = divide(image.height, counts.length)
  if (rows.some((row) => row.size < 1)) throw new Error('图片高度过小，无法切分')

  const tiles: GridTile[] = []
  for (let row = 0; row < counts.length; row += 1) {
    const columns = divide(image.width, counts[row])
    if (columns.some((column) => column.size < 1)) throw new Error('图片宽度过小，无法切分')
    for (let column = 0; column < counts[row]; column += 1) {
      const { start: sx, size: sw } = columns[column]
      const { start: sy, size: sh } = rows[row]
      const canvas = document.createElement('canvas')
      canvas.width = sw
      canvas.height = sh
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('无法创建画布')
      ctx.drawImage(image.image, sx, sy, sw, sh, 0, 0, sw, sh)
      tiles.push({
        name: `tile-${row + 1}-${column + 1}.png`,
        blob: await canvasToBlob(canvas),
        width: sw,
        height: sh,
      })
      canvas.width = canvas.height = 0
    }
  }
  return tiles
}

export async function zipTiles(tiles: GridTile[]): Promise<Blob> {
  const files: Record<string, Uint8Array> = {}
  for (const tile of tiles) files[tile.name] = new Uint8Array(await tile.blob.arrayBuffer())
  const zipped = zipSync(files, { level: 0 })
  return new Blob([zipped.buffer as ArrayBuffer], { type: 'application/zip' })
}

/**
 * 按行分布把 2–9 张图拼成一张图。
 * counts 例如 [3,2] 表示第一行 3 张、第二行 2 张；每行图片等宽铺满，
 * 每张图按目标格子的宽高比居中裁剪，避免拉伸。
 */
export async function composeCollage(
  images: ComposeImage[],
  counts: number[],
  cellSize: number,
  gap: number,
  background: string,
): Promise<LongImageResult> {
  if (images.length < 2) throw new Error('至少选择 2 张图片')
  if (images.length > 9) throw new Error('多图拼图最多 9 张图片')
  if (!(cellSize > 0) || !Number.isSafeInteger(cellSize)) throw new Error('格子边长必须是正整数')
  if (gap < 0) throw new Error('间距不能为负数')
  if (counts.length === 0 || counts.some((count) => count <= 0 || !Number.isInteger(count))) {
    throw new Error('拼接方案不正确')
  }
  if (counts.reduce((sum, count) => sum + count, 0) !== images.length) {
    throw new Error('拼接方案与图片数量不匹配')
  }

  const cols = Math.max(...counts)
  const rowCount = counts.length
  const width = cols * cellSize + (cols - 1) * gap
  const height = rowCount * cellSize + (rowCount - 1) * gap
  if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) {
    throw new Error('拼接后的像素过大，请降低格子边长或换一个方案')
  }

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建画布')
  ctx.fillStyle = background
  ctx.fillRect(0, 0, width, height)
  ctx.imageSmoothingQuality = 'high'

  let index = 0
  counts.forEach((count, row) => {
    const cellWidth = (width - (count - 1) * gap) / count
    const y = row * (cellSize + gap)
    for (let column = 0; column < count; column += 1) {
      const item = images[index]
      index += 1
      const targetRatio = cellWidth / cellSize
      const sourceRatio = item.width / item.height
      let sourceWidth = item.width
      let sourceHeight = item.height
      if (sourceRatio > targetRatio) {
        sourceWidth = item.height * targetRatio
      } else {
        sourceHeight = item.width / targetRatio
      }
      const sx = (item.width - sourceWidth) / 2
      const sy = (item.height - sourceHeight) / 2
      ctx.drawImage(
        item.image,
        sx, sy, sourceWidth, sourceHeight,
        column * (cellWidth + gap), y, cellWidth, cellSize,
      )
    }
  })

  const blob = await canvasToBlob(canvas)
  canvas.width = canvas.height = 0
  return { blob, width, height }
}
