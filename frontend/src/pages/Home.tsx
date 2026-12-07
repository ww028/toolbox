import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { CATEGORY_LABEL, TOOLS } from '@/tools/registry'
import type { ToolCategory, ToolStatus } from '@/tools/registry'
import { isLocalMode } from '@/lib/repo'

const STATUS_LABEL: Record<ToolStatus, string> = {
  planned: '规划中',
  building: '开发中',
  ready: '可用',
}

const CATEGORIES: ToolCategory[] = ['reading', 'image', 'file', 'dev', 'life']

export default function Home() {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<ToolCategory | 'all'>('all')

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return TOOLS.filter((tool) => {
      if (category !== 'all' && tool.category !== category) return false
      if (!keyword) return true
      return tool.name.toLowerCase().includes(keyword) || tool.description.toLowerCase().includes(keyword)
    })
  }, [query, category])

  return (
    <section className="page page--wide">
      <h1 className="page__title">Toolbox</h1>
      <p className="page__subtitle">常用小工具统一入口，统一设计语言。</p>

      <div className="home-toolbar">
        <input
          className="search-input home-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索工具名称或用途"
          aria-label="搜索工具"
        />
        <div className="home-filters" role="group" aria-label="工具分类">
          <button
            type="button"
            className={`home-filter${category === 'all' ? ' is-active' : ''}`}
            onClick={() => setCategory('all')}
          >
            全部
          </button>
          {CATEGORIES.map((item) => (
            <button
              key={item}
              type="button"
              className={`home-filter${category === item ? ' is-active' : ''}`}
              onClick={() => setCategory(item)}
            >
              {CATEGORY_LABEL[item]}
            </button>
          ))}
        </div>
      </div>

      <p className="home-count">
        共 {TOOLS.length} 个工具
        {filtered.length !== TOOLS.length ? ` · 当前显示 ${filtered.length} 个` : ''}
      </p>

      {filtered.length === 0 ? (
        <p className="empty-state">没有匹配的工具，换个关键词或分类试试。</p>
      ) : (
        <ul className="tool-list">
          {filtered.map((tool) => (
            <li key={tool.slug} className="tool-card">
              <Link to={`/tools/${tool.slug}`} className="tool-card__title">
                {tool.name}
              </Link>
              <p className="tool-card__desc">{tool.description}</p>
              <div className="tool-card__footer">
                <Link to={`/tools/${tool.slug}`} className="link-button">
                  打开 →
                </Link>
                <span className="tool-card__tag">{CATEGORY_LABEL[tool.category]}</span>
                {tool.requiresServer && isLocalMode && (
                  <span className="tool-card__tag tool-card__tag--server">仅服务器版</span>
                )}
                <span className="tool-card__status">{STATUS_LABEL[tool.status]}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
