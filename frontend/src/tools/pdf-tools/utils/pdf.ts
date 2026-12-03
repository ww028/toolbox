import { PDFDocument, degrees } from 'pdf-lib'

export async function mergePdfs(buffers: ArrayBuffer[]): Promise<Uint8Array> {
  if (buffers.length === 0) throw new Error('至少需要一份 PDF')
  const merged = await PDFDocument.create()
  for (const buffer of buffers) {
    const source = await PDFDocument.load(buffer)
    const pages = await merged.copyPages(source, source.getPageIndices())
    pages.forEach((page) => merged.addPage(page))
  }
  return merged.save()
}

export async function extractPages(
  buffer: ArrayBuffer,
  pageNumbers: number[],
): Promise<Uint8Array> {
  if (pageNumbers.length === 0) throw new Error('至少选择一页')
  const source = await PDFDocument.load(buffer)
  const output = await PDFDocument.create()
  const pages = await output.copyPages(
    source,
    pageNumbers.map((page) => page - 1),
  )
  pages.forEach((page) => output.addPage(page))
  return output.save()
}

export interface SplitResult {
  filename: string
  bytes: Uint8Array
}

export async function splitPdf(buffer: ArrayBuffer): Promise<SplitResult[]> {
  const source = await PDFDocument.load(buffer)
  const total = source.getPageCount()
  const results: SplitResult[] = []
  for (let index = 0; index < total; index += 1) {
    const output = await PDFDocument.create()
    const [page] = await output.copyPages(source, [index])
    output.addPage(page)
    results.push({
      filename: `page-${String(index + 1).padStart(3, '0')}.pdf`,
      bytes: await output.save(),
    })
  }
  return results
}

export interface OrganizePage {
  pageNumber: number
  rotation: number
}

export async function organizePdf(
  buffer: ArrayBuffer,
  pages: OrganizePage[],
): Promise<Uint8Array> {
  if (pages.length === 0) throw new Error('至少保留一页')
  const source = await PDFDocument.load(buffer)
  const output = await PDFDocument.create()
  for (const item of pages) {
    const [page] = await output.copyPages(source, [item.pageNumber - 1])
    const baseRotation = page.getRotation().angle
    page.setRotation(degrees((((baseRotation + item.rotation) % 360) + 360) % 360))
    output.addPage(page)
  }
  return output.save()
}

export interface PdfImageInput {
  bytes: Uint8Array
  kind: 'jpg' | 'png'
}

export interface ImagesToPdfOptions {
  pageSize: 'a4-portrait' | 'a4-landscape' | 'fit'
  margin: number
}

const A4_SHORT = 595.28
const A4_LONG = 841.89

export async function imagesToPdf(
  images: PdfImageInput[],
  options: ImagesToPdfOptions,
): Promise<Uint8Array> {
  if (images.length === 0) throw new Error('至少选择一张图片')
  const pdf = await PDFDocument.create()

  for (const input of images) {
    const image =
      input.kind === 'jpg' ? await pdf.embedJpg(input.bytes) : await pdf.embedPng(input.bytes)

    if (options.pageSize === 'fit') {
      const naturalWidth = (image.width * 72) / 96
      const naturalHeight = (image.height * 72) / 96
      const scale = Math.min(1, A4_LONG / Math.max(naturalWidth, naturalHeight))
      const width = naturalWidth * scale
      const height = naturalHeight * scale
      const page = pdf.addPage([width, height])
      page.drawImage(image, { x: 0, y: 0, width, height })
      continue
    }

    const [pageWidth, pageHeight] =
      options.pageSize === 'a4-portrait' ? [A4_SHORT, A4_LONG] : [A4_LONG, A4_SHORT]
    const page = pdf.addPage([pageWidth, pageHeight])
    const maxWidth = pageWidth - options.margin * 2
    const maxHeight = pageHeight - options.margin * 2
    const scale = Math.min(maxWidth / image.width, maxHeight / image.height)
    const width = image.width * scale
    const height = image.height * scale
    page.drawImage(image, {
      x: (pageWidth - width) / 2,
      y: (pageHeight - height) / 2,
      width,
      height,
    })
  }

  return pdf.save()
}

export async function convertImageToPng(file: File): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const context = canvas.getContext('2d')
  if (!context) {
    bitmap.close()
    throw new Error('无法创建画布')
  }
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0)
  bitmap.close()

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => (result ? resolve(result) : reject(new Error('图片转换失败'))),
      'image/png',
    )
  })
  return new Uint8Array(await blob.arrayBuffer())
}
