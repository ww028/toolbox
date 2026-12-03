import { useSearchParams } from 'react-router-dom'
import CreateZipPanel from './components/CreateZipPanel'
import ExtractZipPanel from './components/ExtractZipPanel'
import './style.css'

const TABS = [
  { id: 'create', label: '打包 ZIP' },
  { id: 'extract', label: '解压 ZIP' },
] as const

type TabId = (typeof TABS)[number]['id']

export default function ArchiveToolsPage() {
  const [params, setParams] = useSearchParams()
  const requested = params.get('tab')
  const active = (TABS.find((tab) => tab.id === requested)?.id ?? 'create') as TabId

  return (
    <section className="page page--wide zip-page">
      <header className="page-header">
        <div>
          <h1 className="page__title">ZIP 工具</h1>
          <p className="page__subtitle">
            在浏览器内打包、解压 ZIP，支持文件夹相对路径与选中条目重新打包，文件不会上传。
          </p>
        </div>
      </header>

      <div className="zip-layout">
        <nav className="zip-nav" aria-label="ZIP 工具分类">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`zip-nav__item${active === tab.id ? ' is-active' : ''}`}
              aria-current={active === tab.id ? 'page' : undefined}
              onClick={() => setParams({ tab: tab.id })}
            >
              {tab.label}
            </button>
          ))}
        </nav>
        <div className="zip-content">
          {active === 'extract' ? <ExtractZipPanel /> : <CreateZipPanel />}
        </div>
      </div>
    </section>
  )
}
