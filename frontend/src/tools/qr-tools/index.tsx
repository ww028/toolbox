import { useSearchParams } from 'react-router-dom'
import GeneratePanel from './components/GeneratePanel'
import DecodePanel from './components/DecodePanel'
import './style.css'

const TABS = [
  { id: 'generate', label: '生成二维码' },
  { id: 'decode', label: '识别二维码' },
] as const

type TabId = (typeof TABS)[number]['id']

export default function QrToolsPage() {
  const [params, setParams] = useSearchParams()
  const requested = params.get('tab')
  const active = (TABS.find((tab) => tab.id === requested)?.id ?? 'generate') as TabId

  return (
    <section className="page page--wide qr-page">
      <header className="page-header">
        <div>
          <h1 className="page__title">二维码工具</h1>
          <p className="page__subtitle">
            生成可下载的二维码，或上传图片识别二维码内容，全部在浏览器内完成。
          </p>
        </div>
      </header>

      <div className="qr-layout">
        <nav className="qr-nav" aria-label="二维码工具分类">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`qr-nav__item${active === tab.id ? ' is-active' : ''}`}
              aria-current={active === tab.id ? 'page' : undefined}
              onClick={() => setParams({ tab: tab.id })}
            >
              {tab.label}
            </button>
          ))}
        </nav>
        <div className="qr-content">
          {active === 'decode' ? <DecodePanel /> : <GeneratePanel />}
        </div>
      </div>
    </section>
  )
}
