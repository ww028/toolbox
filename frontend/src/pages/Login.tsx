import { useEffect, useState, type FormEvent } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { AuthError, devLogin, requestLoginCode, verifyLoginCode } from '@/lib/api/auth'
import { useAuth } from '@/lib/auth'
import { isLocalMode } from '@/lib/repo'

const DEV_EMAIL = 'dev@toolbox.local'

export default function LoginPage() {
  const { me, refresh } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const nextPath = searchParams.get('next') || ''
  const target = nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : '/tools/markdown-reader'
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [stage, setStage] = useState<'email' | 'code'>('email')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // 启用了统一登录时直接无感跳到 auth.allenwei.top；本地验证码表单只在未启用 SSO 时作兜底
  const ssoUrl =
    me?.sso && !me.authenticated && !isLocalMode
      ? `/api/v1/auth/sso?next=${encodeURIComponent(target)}`
      : ''

  useEffect(() => {
    if (ssoUrl) window.location.replace(ssoUrl)
  }, [ssoUrl])

  if (isLocalMode) return <Navigate to="/" replace />
  if (me?.authenticated) return <Navigate to={target} replace />

  const afterLogin = async () => {
    await refresh()
    navigate(target, { replace: true })
  }

  const goSSO = () => {
    window.location.href = `/api/v1/auth/sso?next=${encodeURIComponent(target)}`
  }

  const handleRequest = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      await requestLoginCode(email)
      setStage('code')
    } catch (err) {
      if (err instanceof AuthError && err.code === 'mail_unavailable') {
        setError('服务器还没配置发信通道，可以先用下面的开发入口登录。')
      } else {
        setError(err instanceof AuthError ? err.message : '发送失败，请稍后再试')
      }
    } finally {
      setBusy(false)
    }
  }

  const handleVerify = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      await verifyLoginCode(email, code.trim())
      await afterLogin()
    } catch (err) {
      setError(err instanceof AuthError ? err.message : '验证失败，请稍后再试')
    } finally {
      setBusy(false)
    }
  }

  const handleDevLogin = async () => {
    setError('')
    setBusy(true)
    try {
      await devLogin(email.trim() || DEV_EMAIL)
      await afterLogin()
    } catch (err) {
      setError(err instanceof AuthError ? err.message : '开发登录失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login">
      <div className="login__card">
        <div className="login__brand">
          <span className="app-brand__mark">TB</span>
          <span>Toolbox</span>
        </div>

        {me?.sso ? (
          <div>
            <p className="login__hint">正在前往统一账号登录…</p>
            <button type="button" className="login-form__submit" onClick={goSSO}>
              继续登录
            </button>
            <p className="login__hint">一次登录可在 ai / tool / trip 之间通行。</p>
          </div>
        ) : me?.enabled === false ? (
          <p className="login__hint">服务端没有启用登录能力，请先配置 AUTH_SECRET 与 AUTH_UID_SALT。</p>
        ) : stage === 'email' ? (
          <form className="login-form" onSubmit={(e) => void handleRequest(e)}>
            <p className="login__hint">用邮箱收取 6 位验证码登录，第一次登录会自动创建账号。</p>
            <label className="login-form__field">
              <span>邮箱</span>
              <input
                type="email"
                autoFocus
                required
                placeholder="you@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="login-form__input"
              />
            </label>
            <button type="submit" className="login-form__submit" disabled={busy}>
              {busy ? '发送中…' : '发送验证码'}
            </button>
          </form>
        ) : (
          <form className="login-form" onSubmit={(e) => void handleVerify(e)}>
            <p className="login__hint">验证码已发送到 <strong>{email}</strong>，10 分钟内有效。</p>
            <label className="login-form__field">
              <span>验证码</span>
              <input
                type="text"
                autoFocus
                required
                inputMode="numeric"
                maxLength={6}
                placeholder="6 位数字"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
                className="login-form__input login-form__input--code"
              />
            </label>
            <button type="submit" className="login-form__submit" disabled={busy}>
              {busy ? '验证中…' : '登录'}
            </button>
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setStage('email')
                setCode('')
                setError('')
              }}
            >
              换个邮箱 / 重新发送
            </button>
          </form>
        )}

        {error && <div className="login__error">{error}</div>}

        {me?.devLoginEnabled && (
          <div className="login__dev">
            <span className="login__dev-title">开发模式</span>
            <p className="login__hint">
              未配置发信服务时，可用这里跳过邮箱验证，直接以指定邮箱登录（仅 AUTH_DEV_LOGIN=1 时出现）。
            </p>
            <button type="button" className="login-form__submit login-form__submit--ghost" disabled={busy} onClick={() => void handleDevLogin()}>
              跳过验证码，直接登录
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
