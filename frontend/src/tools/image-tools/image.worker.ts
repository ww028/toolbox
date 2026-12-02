import { draw, encode } from './encode'
import { formats, type Options } from './formats'

self.onmessage = async ({ data }: MessageEvent<{ file: Blob; opts: Options }>) => {
  const { file, opts } = data
  let bitmap: ImageBitmap | undefined
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const canvas = new OffscreenCanvas(opts.width, opts.height)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas 不可用')
    draw(ctx, bitmap, opts, { width: bitmap.width, height: bitmap.height })
    bitmap.close()
    bitmap = undefined
    const blob = await encode(opts, quality => canvas.convertToBlob({ type: formats[opts.format].mime, quality }))
    self.postMessage({ blob })
  } catch {
    self.postMessage({ fallback: true })
  } finally { bitmap?.close() }
}
