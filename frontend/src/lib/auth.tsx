import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { getMe, logout as apiLogout, type Me } from '@/lib/api/auth'
import { isLocalMode } from '@/lib/repo'

interface AuthState {
  me: Me | null
  loading: boolean
  refresh: () => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

const LOCAL_ME: Me = { authenticated: true, enabled: false }

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(isLocalMode ? LOCAL_ME : null)
  const [loading, setLoading] = useState(!isLocalMode)

  const refresh = useCallback(async () => {
    if (isLocalMode) {
      setMe(LOCAL_ME)
      setLoading(false)
      return
    }
    try {
      setMe(await getMe())
    } catch {
      // /auth/me 本身出错时按未登录处理，避免页面卡在空白
      setMe({ authenticated: false, enabled: true })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const signOut = useCallback(async () => {
    try {
      await apiLogout()
    } finally {
      setMe({ authenticated: false, enabled: true })
    }
  }, [])

  return <AuthContext.Provider value={{ me, loading, refresh, signOut }}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth 必须在 AuthProvider 内使用')
  return ctx
}

/** 服务器版未登录时跳转登录页；纯前端版直接放行 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth()
  if (isLocalMode) return <>{children}</>
  if (loading) return <div className="empty-state">加载中…</div>
  if (!me?.authenticated) return <Navigate to="/login" replace />
  return <>{children}</>
}
