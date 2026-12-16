import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { TOOLS } from '@/tools/registry'
import { isLocalMode } from '@/lib/repo'
import { useAuth } from '@/lib/auth'
import { formatBytes } from '@/lib/format'
import type { Usage } from '@/lib/api/auth'

/** 用量配色档位，与后台列表保持一致 */
function usageLevel(quota: Usage): 'ok' | 'warn' | 'danger' {
  const ratio = quota.usedBytes / Math.max(1, quota.quotaBytes)
  if (ratio >= 0.9) return 'danger'
  if (ratio >= 0.7) return 'warn'
  return 'ok'
}

/**
 * 全局布局：桌面为左侧工具导航 + 右侧内容区，移动端侧栏收进抽屉。
 * 侧栏条目由 registry 推导，新增工具不需要改这里。
 */
export default function DefaultLayout() {
  const { me, signOut } = useAuth()
  const location = useLocation()
  const [navOpen, setNavOpen] = useState(false)

  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState('')

  async function handleSignOut() {
    if (signingOut) return
    setSigningOut(true)
    setSignOutError('')
    try {
      await signOut()
    } catch {
      setSignOutError('退出未确认，请检查网络后重试。')
    } finally {
      setSigningOut(false)
    }
  }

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
          {me?.role === 'admin' && (
            <NavLink to="/admin" className="app-nav__item app-nav__item--admin" onClick={() => setNavOpen(false)}>
              管理后台
            </NavLink>
          )}
          <div className="app-nav__divider" />
          <NavLink to="/settings/ai" className="app-nav__item" onClick={() => setNavOpen(false)}>
            AI 设置
          </NavLink>
        </nav>

        {!isLocalMode && me?.authenticated && (
          <div className="app-account">
            <div className="app-account__info">
              <span className="app-account__email" title={me.email}>
                {me.email}
              </span>
              {me.quota && (
                <div
                  className="app-usage"
                  title={`文档 ${formatBytes(me.quota.documentBytes)} · 图片 ${formatBytes(me.quota.imageBytes + me.quota.versionBytes)} · 电子书 ${formatBytes(me.quota.ebookBytes ?? 0)}`}
                >
                  <span className="quota-bar quota-bar--slim" data-level={usageLevel(me.quota)}>
                    <span
                      style={{
                        width: `${Math.min(100, Math.round((me.quota.usedBytes / Math.max(1, me.quota.quotaBytes)) * 100))}%`,
                      }}
                    />
                  </span>
                  <span className="app-usage__text">
                    {formatBytes(me.quota.usedBytes)} / {formatBytes(me.quota.quotaBytes)}
                  </span>
                </div>
              )}
            </div>
            <button type="button" className="link-button" disabled={signingOut} onClick={() => void handleSignOut()}>
              {signingOut ? '退出中…' : '退出'}
            </button>
            {signOutError && <span className="app-account__error" role="alert">{signOutError}</span>}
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
