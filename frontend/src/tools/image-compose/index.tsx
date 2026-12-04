import { useSearchParams } from 'react-router-dom'
import LongPanel from './components/LongPanel'
import GridPanel from './components/GridPanel'
import './style.css'

const TABS = [
  { id: 'long', label: '长图拼接' },
  { id: 'grid', label: '九宫格切图' },
] as const

type TabId = (typeof TABS)[number]['id']

export default function ImageComposePage() {
  const [params, setParams] = useSearchParams()
  const requested = params.get('tab')
  const active = (TABS.find((tab) => tab.id === requested)?.id ?? 'long') as TabId

  return (
    <section className="page page--wide ic-page">
      <header className="page-header">
        <div>
          <h1 className="page__title">拼图与切图</h1>
          <p className="page__subtitle">
            多图拼长图、单图切九宫格，全部在浏览器内完成，文件不会上传。
          </p>
        </div>
      </header>

      <div className="ic-layout">
        <nav className="ic-nav" aria-label="拼图与切图分类">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`ic-nav__item${active === tab.id ? ' is-active' : ''}`}
              aria-current={active === tab.id ? 'page' : undefined}
              onClick={() => setParams({ tab: tab.id })}
            >
              {tab.label}
            </button>
          ))}
        </nav>
        <div className="ic-content">
          {active === 'grid' ? <GridPanel /> : <LongPanel />}
        </div>
      </div>
    </section>
  )
}
