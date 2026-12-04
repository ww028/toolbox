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

export async function splitNineGrid(image: ComposeImage): Promise<GridTile[]> {
  const columns = [0, 1, 2].map((column) => {
    const start = Math.round(column * image.width / 3)
    const end = column === 2 ? image.width : Math.round((column + 1) * image.width / 3)
    return { start, size: end - start }
  })
  const rows = [0, 1, 2].map((row) => {
    const start = Math.round(row * image.height / 3)
    const end = row === 2 ? image.height : Math.round((row + 1) * image.height / 3)
    return { start, size: end - start }
  })

  const tiles: GridTile[] = []
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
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
 * 把最多 9 张图片按选择顺序填入 3×3 九宫格。
 * 每张图居中裁剪成正方形后绘制，避免拉伸；不足 9 张时用背景色填充空位。
 */
export async function composeNineGrid(
  images: ComposeImage[],
  cellSize: number,
  gap: number,
  background: string,
): Promise<LongImageResult> {
  if (images.length === 0) throw new Error('至少选择一张图片')
  if (images.length > 9) throw new Error('九宫格最多 9 张图片')
  if (!(cellSize > 0) || !Number.isSafeInteger(cellSize)) throw new Error('格子边长必须是正整数')
  if (gap < 0) throw new Error('间距不能为负数')

  const side = cellSize * 3 + gap * 2
  if (side > MAX_SIDE || side * side > MAX_PIXELS) {
    throw new Error('生成的九宫格像素过大，请降低格子边长')
  }

  const canvas = document.createElement('canvas')
  canvas.width = side
  canvas.height = side
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建画布')
  ctx.fillStyle = background
  ctx.fillRect(0, 0, side, side)
  ctx.imageSmoothingQuality = 'high'

  images.forEach((item, index) => {
    const row = Math.floor(index / 3)
    const column = index % 3
    const sourceSide = Math.min(item.width, item.height)
    const sx = (item.width - sourceSide) / 2
    const sy = (item.height - sourceSide) / 2
    ctx.drawImage(
      item.image,
      sx, sy, sourceSide, sourceSide,
      column * (cellSize + gap), row * (cellSize + gap), cellSize, cellSize,
    )
  })

  const blob = await canvasToBlob(canvas)
  canvas.width = canvas.height = 0
  return { blob, width: side, height: side }
}
