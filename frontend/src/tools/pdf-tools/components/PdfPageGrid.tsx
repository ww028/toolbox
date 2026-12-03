import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { OrganizePage } from '../utils/pdf'
import PdfPageCanvas from './PdfPageCanvas'

interface Props {
  doc: PDFDocumentProxy
  pages: OrganizePage[]
  selected: Set<number>
  onToggle: (pageNumber: number) => void
}

export default function PdfPageGrid({ doc, pages, selected, onToggle }: Props) {
  return (
    <div className="pdf-grid">
      {pages.map((page, index) => (
        <button
          key={page.pageNumber}
          type="button"
          className={`pdf-thumb${selected.has(page.pageNumber) ? ' is-selected' : ''}`}
          aria-pressed={selected.has(page.pageNumber)}
          onClick={() => onToggle(page.pageNumber)}
        >
          <span className="pdf-thumb__order">{index + 1}</span>
          <span className="pdf-thumb__check" aria-hidden>
            {selected.has(page.pageNumber) ? '✓' : ''}
          </span>
          <span className="pdf-thumb__canvas">
            <span
              className={`pdf-thumb__rotator${page.rotation ? ` is-rot-${page.rotation}` : ''}`}
            >
              <PdfPageCanvas doc={doc} pageNumber={page.pageNumber} maxWidth={150} />
            </span>
          </span>
          <span className="pdf-thumb__label">
            第 {page.pageNumber} 页
            {page.rotation > 0 && <span className="pdf-thumb__rotation">↻ {page.rotation}°</span>}
          </span>
        </button>
      ))}
    </div>
  )
}
