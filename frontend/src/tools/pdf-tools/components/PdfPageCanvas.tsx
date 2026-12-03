import { useEffect, useRef } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { renderPageThumb } from '../utils/pdfjs'

interface Props {
  doc: PDFDocumentProxy
  pageNumber: number
  maxWidth?: number
  className?: string
}

export default function PdfPageCanvas({ doc, pageNumber, maxWidth = 150, className }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const page = await doc.getPage(pageNumber)
      if (cancelled || !canvasRef.current) {
        page.cleanup()
        return
      }
      await renderPageThumb(page, canvasRef.current, maxWidth)
      page.cleanup()
    })().catch(() => {
      // 文档销毁或页面切换时的渲染取消不需要打扰用户
    })
    return () => {
      cancelled = true
    }
  }, [doc, pageNumber, maxWidth])

  return <canvas ref={canvasRef} className={className} />
}
