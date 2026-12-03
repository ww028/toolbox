import { useSearchParams } from 'react-router-dom'
import MergePanel from './components/MergePanel'
import SplitPanel from './components/SplitPanel'
import OrganizePanel from './components/OrganizePanel'
import ImagesToPdfPanel from './components/ImagesToPdfPanel'
import PdfToImagesPanel from './components/PdfToImagesPanel'
import './style.css'

const TABS = [
  { id: 'merge', label: '合并' },
  { id: 'split', label: '拆分 / 提取' },
  { id: 'organize', label: '页面整理' },
  { id: 'images', label: '图片转 PDF' },
  { id: 'export', label: 'PDF 转图片' },
] as const

type TabId = (typeof TABS)[number]['id']

function renderTab(tab: TabId) {
  switch (tab) {
    case 'split':
      return <SplitPanel />
    case 'organize':
      return <OrganizePanel />
    case 'images':
      return <ImagesToPdfPanel />
    case 'export':
      return <PdfToImagesPanel />
    default:
      return <MergePanel />
  }
}

export default function PdfToolsPage() {
  const [params, setParams] = useSearchParams()
  const requested = params.get('tab')
  const active = (TABS.find((tab) => tab.id === requested)?.id ?? 'merge') as TabId

  return (
    <section className="page page--wide pdf-page">
      <header className="page-header">
        <div>
          <h1 className="page__title">PDF 工具箱</h1>
          <p className="page__subtitle">
            合并、拆分、整理页面、图片转 PDF、PDF 转图片，全部在浏览器内完成，文件不会上传。
          </p>
        </div>
      </header>

      <div className="pdf-layout">
        <nav className="pdf-nav" aria-label="PDF 工具分类">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`pdf-nav__item${active === tab.id ? ' is-active' : ''}`}
              aria-current={active === tab.id ? 'page' : undefined}
              onClick={() => setParams({ tab: tab.id })}
            >
              {tab.label}
            </button>
          ))}
        </nav>
        <div className="pdf-content">{renderTab(active)}</div>
      </div>
    </section>
  )
}
