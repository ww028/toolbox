import { NavLink, Outlet } from 'react-router-dom'
import { TOOLS } from '@/tools/registry'
import { isLocalMode } from '@/lib/repo'
import { useAuth } from '@/lib/auth'

/**
 * 全局布局：左侧工具导航 + 右侧内容区。
 * 侧栏条目由 registry 推导，新增工具不需要改这里。
 */
export default function DefaultLayout() {
  const { me, signOut } = useAuth()

  return (
    <div className="app-shell">
      <aside className="app-sidebar">
        <div className="app-brand">
          <span className="app-brand__mark">TB</span>
          <span>Toolbox</span>
          {isLocalMode && <span className="app-brand__tag">本地版</span>}
        </div>

        <nav className="app-nav">
          <NavLink to="/" end className="app-nav__item">
            首页
          </NavLink>
          {TOOLS.map((tool) => (
            <NavLink
              key={tool.slug}
              to={`/tools/${tool.slug}`}
              className="app-nav__item"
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

      <main className="app-main">
        <Outlet />
      </main>
    </div>
  )
}
