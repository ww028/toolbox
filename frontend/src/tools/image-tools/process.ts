import { draw, encode, matches } from './encode'
import { checkPixels, formats, type Options, type Source } from './formats'

function write(canvas: HTMLCanvasElement, mime: string, quality: number) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('编码失败，请尝试较小尺寸。')), mime, quality))
}
export async function supportsWebp() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  try { return await matches(await write(canvas, formats.webp.mime, .8), 'webp') }
  catch { return false }
}

function workerEncode(file: Blob, opts: Options, signal: AbortSignal): Promise<Blob | undefined> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./image.worker.ts', import.meta.url), { type: 'module' })
    const end = () => { worker.terminate(); signal.removeEventListener('abort', abort) }
    const abort = () => { end(); reject(signal.reason) }
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }) => { end(); resolve(data.blob) }
    worker.onerror = () => { end(); resolve(undefined) }
    worker.postMessage({ file, opts })
  })
}

export async function processImage(source: Source, opts: Options, signal: AbortSignal) {
  checkPixels(opts, source)
  const unchanged = !opts.crop && !opts.rotate && !opts.flipX && !opts.flipY && !opts.watermark && opts.format === source.format && opts.width === source.width && opts.height === source.height
  if (unchanged && (opts.mode === 'none' || (opts.mode === 'target' && source.file.size <= opts.target))) {
    return { blob: source.file.slice(0, source.file.size, formats[source.format].mime), original: true }
  }
  let blob: Blob | undefined
  if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
    try { blob = await workerEncode(source.file.slice(0, source.file.size, formats[source.format].mime), opts, signal) }
    catch { signal.throwIfAborted() }
  }
  if (!blob) {
    signal.throwIfAborted()
    const image = new Image()
    image.src = source.url
    await image.decode()
    signal.throwIfAborted()
    const canvas = document.createElement('canvas')
    try {
      canvas.width = opts.width
      canvas.height = opts.height
      if (canvas.width !== opts.width || canvas.height !== opts.height) throw new Error('浏览器不支持此输出尺寸。')
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('当前设备没有足够内存生成此图。')
      draw(ctx, image, opts, source)
      blob = await encode(opts, q => write(canvas, formats[opts.format].mime, q), signal)
    } finally { canvas.width = canvas.height = 0 }
  }
  return { blob, original: false }
}
