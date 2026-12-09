import { useEffect, useState } from 'react'
import { ApiError } from '@/lib/api/client'
import { getServerAiConfig, type ServerAiConfig } from '@/lib/api/ai'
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

  if (!isLocalMode) {
    return (
      <section className="page ai-settings-page">
        <h1 className="page__title">AI 设置</h1>
        <p className="page__subtitle">服务器版的 AI 配置由部署环境统一管理，浏览器不保存第三方密钥。</p>
        <div className="ai-settings-card">
          {serverError && <p className="ai-settings-error">{serverError}</p>}
          {!serverError && !serverConfig && <p className="ai-settings-note">正在读取服务端配置…</p>}
          {serverConfig && (
            <>
              <p className="ai-settings-status">
                {serverConfig.enabled ? '服务端 AI 已启用' : '服务端 AI 未配置'}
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
                如需修改请求地址、模型或 Key，请调整服务端 SILICONFLOW_* 环境变量并重启后端。
              </p>
            </>
          )}
        </div>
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
