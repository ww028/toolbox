import { Link } from 'react-router-dom'
import { TOOLS } from '@/tools/registry'
import type { ToolStatus } from '@/tools/registry'

const STATUS_LABEL: Record<ToolStatus, string> = {
  planned: '规划中',
  building: '开发中',
  ready: '可用',
}

export default function Home() {
  return (
    <section className="page page--wide">
      <h1 className="page__title">Toolbox</h1>
      <p className="page__subtitle">常用小工具统一入口，统一设计语言。</p>

      <ul className="tool-list">
        {TOOLS.map((tool) => (
          <li key={tool.slug} className="tool-card">
            <Link to={`/tools/${tool.slug}`} className="tool-card__title">
              {tool.name}
            </Link>
            <p className="tool-card__desc">{tool.description}</p>
            <div className="tool-card__footer">
              <Link to={`/tools/${tool.slug}`} className="link-button">
                打开 →
              </Link>
              <span className="tool-card__status">{STATUS_LABEL[tool.status]}</span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
