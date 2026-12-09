import { useEffect, useState } from 'react'
import { ApiError } from '@/lib/api/client'
import { clearUserAiKey, getServerAiConfig, saveUserAiKey, type ServerAiConfig } from '@/lib/api/ai'
import { isLocalMode } from '@/lib/repo'
import {
  AI_MODEL_SUGGESTIONS,
  DEFAULT_BASE_URL,
  forgetKeyForBase,
  getKeyForBase,
  isUsableBaseUrl,
  loadAiSettings,
  normalizeBaseUrl,
  saveAiSettings,
  saveKeyForBase,
  type AiSettings,
} from '@/lib/ai/settings'
import './AiSettings.css'

export default function AiSettingsPage() {
  const [settings, setSettings] = useState<AiSettings>(() => loadAiSettings())
  const [keyInput, setKeyInput] = useState('')
  const [remember, setRemember] = useState(settings.rememberKey)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [serverConfig, setServerConfig] = useState<ServerAiConfig | null>(null)
  const [serverError, setServerError] = useState('')
  const [userKeyInput, setUserKeyInput] = useState('')
  const [userKeyBusy, setUserKeyBusy] = useState(false)
  const [userKeyNotice, setUserKeyNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  const savedKey = getKeyForBase(settings.baseUrl)
  const customModel = !AI_MODEL_SUGGESTIONS.includes(settings.model)

  useEffect(() => {
    if (isLocalMode) return
    let cancelled = false
    void getServerAiConfig()
      .then((config) => {
        if (!cancelled) setServerConfig(config)
      })
      .catch((err) => {
        if (!cancelled) setServerError(err instanceof ApiError ? err.message : '加载服务端 AI 配置失败')
      })
    return () => {
      cancelled = true
    }
  }, [])

  const save = () => {
    setError('')
    setNotice('')
    if (!isUsableBaseUrl(settings.baseUrl)) {
      setError('请求地址必须是合法的 http 或 https 地址')
      return
    }
    if (!settings.model.trim()) {
      setError('模型名称不能为空')
      return
    }

    const baseUrl = normalizeBaseUrl(settings.baseUrl)
    const model = settings.model.trim()
    const next: AiSettings = { baseUrl, model, rememberKey: remember }
    saveAiSettings(next)
    if (keyInput.trim()) {
      saveKeyForBase(baseUrl, keyInput, remember)
    } else if (savedKey) {
      saveKeyForBase(baseUrl, savedKey, remember)
    }
    setSettings(next)
    setKeyInput('')
    setNotice('已保存，电子书 AI 与出行清单 AI 都会使用这份配置')
    window.setTimeout(() => setNotice(''), 3000)
  }

  const clearKey = () => {
    forgetKeyForBase(settings.baseUrl)
    setKeyInput('')
    setNotice('已清除当前请求地址的 API Key')
    window.setTimeout(() => setNotice(''), 3000)
  }

  const refreshServerConfig = async () => {
    try {
      setServerConfig(await getServerAiConfig())
      setServerError('')
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : '加载服务端 AI 配置失败')
    }
  }

  const saveUserKey = async () => {
    const key = userKeyInput.trim()
    if (!key) {
      setUserKeyNotice({ tone: 'error', text: '请输入个人 Key' })
      return
    }
    setUserKeyBusy(true)
    setUserKeyNotice(null)
    try {
      await saveUserAiKey(key)
      setUserKeyInput('')
      await refreshServerConfig()
      setUserKeyNotice({ tone: 'ok', text: '已保存个人 Key，之后的 AI 请求会优先使用它' })
    } catch (err) {
      setUserKeyNotice({ tone: 'error', text: err instanceof ApiError ? err.message : '保存个人 Key 失败' })
    } finally {
      setUserKeyBusy(false)
    }
  }

  const clearUserKey = async () => {
    if (!window.confirm('清除已保存的个人 Key？清除后会回退到服务端 Key。')) return
    setUserKeyBusy(true)
    setUserKeyNotice(null)
    try {
      await clearUserAiKey()
      await refreshServerConfig()
      setUserKeyNotice({ tone: 'ok', text: '已清除个人 Key' })
    } catch (err) {
      setUserKeyNotice({ tone: 'error', text: err instanceof ApiError ? err.message : '清除个人 Key 失败' })
    } finally {
      setUserKeyBusy(false)
    }
  }

  if (!isLocalMode) {
    return (
      <section className="page ai-settings-page">
        <h1 className="page__title">AI 设置</h1>
        <p className="page__subtitle">
          服务器版的模型与请求地址由部署环境统一管理；你可以填写自己的 API Key，只加密保存在服务端。
        </p>
        <div className="ai-settings-card">
          {serverError && <p className="ai-settings-error">{serverError}</p>}
          {!serverError && !serverConfig && <p className="ai-settings-note">正在读取服务端配置…</p>}
          {serverConfig && (
            <>
              <p className="ai-settings-status">
                {serverConfig.serverKeyEnabled
                  ? (serverConfig.userKeySet ? '服务端 AI 已启用，AI 请求优先使用你的个人 Key。' : '服务端 AI 已启用，当前使用服务端 Key。')
                  : (serverConfig.userKeySet ? '服务端未配置统一 Key，当前使用你的个人 Key。' : '服务端 AI 未配置。')}
                {serverConfig.model ? ` · 默认模型 ${serverConfig.model}` : ''}
              </p>
              {serverConfig.recipientHost && (
                <p className="ai-settings-note">请求接收方：{serverConfig.recipientHost}</p>
              )}
              {serverConfig.profiles && Object.keys(serverConfig.profiles).length > 0 && (
                <ul className="ai-settings-profile-list">
                  {Object.entries(serverConfig.profiles).map(([name, profile]) => (
                    <li key={name}>
                      <span>{name}</span>
                      <span>{profile.model ?? '未配置模型'}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="ai-settings-note">
                如需修改请求地址或模型，请调整服务端 SILICONFLOW_* 环境变量并重启后端。
              </p>
            </>
          )}
        </div>

        {serverConfig && (serverConfig.userKeyEnabled ? (
          <div className="ai-settings-card">
            <p className="ai-settings-status">
              {serverConfig.userKeySet ? '已保存个人 Key' : '未设置个人 Key'}
            </p>
            <div className="ai-settings-grid">
              <label className="ai-settings-field ai-settings-field--wide">
                <span>个人 API Key</span>
                <input
                  className="ai-settings-input"
                  type="password"
                  autoComplete="off"
                  value={userKeyInput}
                  placeholder={serverConfig.userKeySet ? '已保存（不回显），输入新 Key 可覆盖' : '粘贴你的 SiliconFlow Key'}
                  onChange={(event) => setUserKeyInput(event.target.value)}
                  disabled={userKeyBusy}
                />
              </label>
            </div>
            <p className="ai-settings-note">
              Key 只加密保存在服务端，保存后不回显；模型与请求地址仍由服务端统一配置。
            </p>
            <div className="ai-settings-actions">
              <button
                type="button"
                className="primary-button"
                disabled={userKeyBusy || !userKeyInput.trim()}
                onClick={() => void saveUserKey()}
              >
                {userKeyBusy ? '保存中…' : '保存个人 Key'}
              </button>
              {serverConfig.userKeySet && (
                <button type="button" className="ghost-button" disabled={userKeyBusy} onClick={() => void clearUserKey()}>
                  清除个人 Key
                </button>
              )}
            </div>
            {userKeyNotice && (
              <p className={userKeyNotice.tone === 'ok' ? 'ai-settings-success' : 'ai-settings-error'}>{userKeyNotice.text}</p>
            )}
          </div>
        ) : (
          <div className="ai-settings-card">
            <p className="ai-settings-status">服务端未开启个人 Key</p>
            <p className="ai-settings-note">AI 使用服务端统一配置；如需使用自己的额度，请让部署者配置 USER_AI_KEY_SECRET。</p>
          </div>
        ))}
      </section>
    )
  }

  return (
    <section className="page ai-settings-page">
      <h1 className="page__title">AI 设置</h1>
      <p className="page__subtitle">
        这里统一管理纯前端版的 AI 请求地址、模型与 Key，电子书 AI 和出行清单 AI 都会读取这份配置。
      </p>

      <div className="ai-settings-card">
        <div className="ai-settings-grid">
          <label className="ai-settings-field">
            <span>请求地址</span>
            <input
              className="ai-settings-input"
              value={settings.baseUrl}
              placeholder={DEFAULT_BASE_URL}
              onChange={(event) => setSettings({ ...settings, baseUrl: event.target.value })}
            />
          </label>

          <label className="ai-settings-field">
            <span>模型</span>
            <select
              className="ai-settings-input"
              value={customModel ? '__custom__' : settings.model}
              onChange={(event) => {
                const value = event.target.value
                setSettings({ ...settings, model: value === '__custom__' ? '' : value })
              }}
            >
              {AI_MODEL_SUGGESTIONS.map((model) => (
                <option key={model} value={model}>{model}</option>
              ))}
              <option value="__custom__">自定义模型…</option>
            </select>
            {customModel && (
              <input
                className="ai-settings-input"
                value={settings.model}
                placeholder="输入模型名称，例如 Qwen/Qwen2.5-7B-Instruct"
                onChange={(event) => setSettings({ ...settings, model: event.target.value })}
              />
            )}
            <span className="ai-settings-hint">模型是否免费以 SiliconFlow 账户为准，可在这里自定义模型名。</span>
          </label>

          <label className="ai-settings-field ai-settings-field--wide">
            <span>API Key</span>
            <input
              className="ai-settings-input"
              type="password"
              autoComplete="off"
              value={keyInput}
              placeholder={savedKey ? '已保存，留空沿用' : 'sk-...'}
              onChange={(event) => setKeyInput(event.target.value)}
            />
          </label>
        </div>

        <label className="ai-settings-check">
          <input
            type="checkbox"
            checked={remember}
            onChange={(event) => setRemember(event.target.checked)}
          />
          记住 Key（不勾选时只保留到关闭浏览器）
        </label>

        <p className="ai-settings-note">
          {savedKey ? '当前请求地址已保存 Key。' : '当前请求地址还没有保存 Key。'}
          Key 只保存在当前浏览器，不会上传到 Toolbox 服务端。
        </p>

        {error && <p className="ai-settings-error">{error}</p>}
        {notice && <p className="ai-settings-success">{notice}</p>}

        <div className="ai-settings-actions">
          <button type="button" className="primary-button" onClick={save}>
            保存设置
          </button>
          <button type="button" className="ghost-button" onClick={clearKey} disabled={!savedKey}>
            清除 Key
          </button>
        </div>
      </div>
    </section>
  )
}
