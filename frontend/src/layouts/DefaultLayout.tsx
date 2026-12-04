import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { TOOLS } from '@/tools/registry'
import { isLocalMode } from '@/lib/repo'
import { useAuth } from '@/lib/auth'

/**
 * 全局布局：桌面为左侧工具导航 + 右侧内容区，移动端侧栏收进抽屉。
 * 侧栏条目由 registry 推导，新增工具不需要改这里。
 */
export default function DefaultLayout() {
  const { me, signOut } = useAuth()
  const location = useLocation()
  const [navOpen, setNavOpen] = useState(false)

  useEffect(() => {
    setNavOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (!navOpen) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNavOpen(false)
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [navOpen])

  return (
    <div className={`app-shell${navOpen ? ' is-nav-open' : ''}`}>
      <header className="app-topbar">
        <NavLink to="/" className="app-brand app-brand--topbar" onClick={() => setNavOpen(false)}>
          <span className="app-brand__mark">TB</span>
          <span>Toolbox</span>
          {isLocalMode && <span className="app-brand__tag">本地版</span>}
        </NavLink>
        <button
          type="button"
          className="app-topbar__toggle"
          aria-label={navOpen ? '关闭导航' : '打开导航'}
          aria-expanded={navOpen}
          aria-controls="app-sidebar"
          onClick={() => setNavOpen((open) => !open)}
        >
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
            <path d="M3 5.5h14M3 10h14M3 14.5h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
      </header>

      <aside id="app-sidebar" className="app-sidebar">
        <div className="app-brand">
          <span className="app-brand__mark">TB</span>
          <span>Toolbox</span>
          {isLocalMode && <span className="app-brand__tag">本地版</span>}
        </div>

        <nav className="app-nav">
          <NavLink to="/" end className="app-nav__item" onClick={() => setNavOpen(false)}>
            首页
          </NavLink>
          {TOOLS.map((tool) => (
            <NavLink
              key={tool.slug}
              to={`/tools/${tool.slug}`}
              className="app-nav__item"
              onClick={() => setNavOpen(false)}
            >
              {tool.name}
            </NavLink>
          ))}
        </nav>

        {!isLocalMode && me?.authenticated && (
          <div className="app-account">
            <span className="app-account__email" title={me.email}>
              {me.email}
            </span>
            <button type="button" className="link-button" onClick={() => void signOut()}>
              退出
            </button>
          </div>
        )}
      </aside>

      {navOpen && <button type="button" className="app-nav-backdrop" aria-label="关闭导航" onClick={() => setNavOpen(false)} />}

      <main className="app-main">
        <Outlet />
      </main>
    </div>
  )
}
