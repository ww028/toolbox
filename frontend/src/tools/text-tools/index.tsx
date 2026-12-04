import { useSearchParams } from 'react-router-dom'
import JsonTool from './components/JsonTool'
import DiffTool from './components/DiffTool'
import EncodeTool from './components/EncodeTool'
import HashTool from './components/HashTool'
import TimestampTool from './components/TimestampTool'
import UuidTool from './components/UuidTool'
import RegexTool from './components/RegexTool'
import './style.css'

const TABS = [
  { id: 'json', label: 'JSON / YAML' },
  { id: 'diff', label: '文本对比' },
  { id: 'encode', label: '编码转换' },
  { id: 'hash', label: 'Hash' },
  { id: 'timestamp', label: '时间戳' },
  { id: 'uuid', label: 'UUID' },
  { id: 'regex', label: '正则测试' },
] as const

type TabId = (typeof TABS)[number]['id']

function renderTab(tab: TabId) {
  switch (tab) {
    case 'diff':
      return <DiffTool />
    case 'encode':
      return <EncodeTool />
    case 'hash':
      return <HashTool />
    case 'timestamp':
      return <TimestampTool />
    case 'uuid':
      return <UuidTool />
    case 'regex':
      return <RegexTool />
    default:
      return <JsonTool />
  }
}

export default function TextToolsPage() {
  const [params, setParams] = useSearchParams()
  const requested = params.get('tab')
  const active = (TABS.find((tab) => tab.id === requested)?.id ?? 'json') as TabId

  return (
    <section className={`page page--wide tt-page${active === 'json' ? ' tt-page--fill' : ''}`}>
      <header className="page-header">
        <div>
          <h1 className="page__title">文本与编码</h1>
          <p className="page__subtitle">
            格式化、对比、编解码、Hash、时间戳与正则测试，全部在浏览器本地完成，不上传内容。
          </p>
        </div>
      </header>

      <div className="tt-layout">
        <nav className="tt-nav" aria-label="文本工具分类">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`tt-nav__item${active === tab.id ? ' is-active' : ''}`}
              aria-current={active === tab.id ? 'page' : undefined}
              onClick={() => setParams({ tab: tab.id })}
            >
              {tab.label}
            </button>
          ))}
        </nav>
        <div className="tt-content">{renderTab(active)}</div>
      </div>
    </section>
  )
}
