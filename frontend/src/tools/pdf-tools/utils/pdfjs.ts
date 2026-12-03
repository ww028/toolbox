import * as pdfjsLib from 'pdfjs-dist'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl

export interface OpenedPdf {
  doc: PDFDocumentProxy
  destroy: () => Promise<void>
}

export async function openPdf(data: ArrayBuffer): Promise<OpenedPdf> {
  // pdfjs 会把 buffer 转移给 Worker，必须传副本，避免 pdf-lib 那份被 detach
  const copy = new Uint8Array(data.slice(0))
  const task = pdfjsLib.getDocument({ data: copy })
  const doc = await task.promise
  return {
    doc,
    destroy: () => task.destroy(),
  }
}

export async function renderPageThumb(
  page: PDFPageProxy,
  canvas: HTMLCanvasElement,
  maxWidth = 160,
): Promise<void> {
  const base = page.getViewport({ scale: 1 })
  const scale = Math.max(0.1, Math.min(maxWidth / base.width, 2))
  const viewport = page.getViewport({ scale })
  const dpr = Math.min(window.devicePixelRatio || 1, 2)

  canvas.width = Math.max(1, Math.floor(viewport.width * dpr))
  canvas.height = Math.max(1, Math.floor(viewport.height * dpr))
  canvas.style.width = `${Math.floor(viewport.width)}px`
  canvas.style.height = `${Math.floor(viewport.height)}px`

  const context = canvas.getContext('2d')
  if (!context) throw new Error('无法创建画布')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)

  await page.render({
    canvasContext: context,
    viewport,
    transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
  }).promise
}

export interface RenderedImage {
  blob: Blob
  width: number
  height: number
  scale: number
}

const MAX_PIXELS = 40_000_000

export async function renderPageToImage(
  page: PDFPageProxy,
  scale: number,
  type: 'image/png' | 'image/jpeg',
  quality = 0.92,
): Promise<RenderedImage> {
  let viewport = page.getViewport({ scale })
  let actualScale = scale
  const pixels = viewport.width * viewport.height
  if (pixels > MAX_PIXELS) {
    actualScale = scale * Math.sqrt(MAX_PIXELS / pixels)
    viewport = page.getViewport({ scale: actualScale })
  }

  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(viewport.width))
  canvas.height = Math.max(1, Math.round(viewport.height))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('无法创建画布')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)

  await page.render({
    canvasContext: context,
    viewport,
    background: '#ffffff',
  }).promise

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => (result ? resolve(result) : reject(new Error('导出图片失败'))),
      type,
      quality,
    )
  })

  return {
    blob,
    width: canvas.width,
    height: canvas.height,
    scale: actualScale,
  }
}
