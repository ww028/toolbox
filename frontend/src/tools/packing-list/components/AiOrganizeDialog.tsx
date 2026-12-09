import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChecklistAiError, requestChecklistAi } from '@/lib/api/checklist-ai'
import { isLocalMode } from '@/lib/repo'
import { DEFAULT_MODEL, getKeyForBase, loadAiSettings, normalizeBaseUrl } from '@/lib/ai/settings'
import { parseChecklistAiContent, type ParsedAiChecklist } from '../ai/organize'
import { checklistRepository } from '../repository'
import type { Checklist } from '../types'

interface Props {
  open: boolean
  onClose: () => void
  onCreated: (checklist: Checklist) => void
}

type Phase = 'input' | 'loading' | 'preview'

export default function AiOrganizeDialog({ open, onClose, onCreated }: Props) {
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const [phase, setPhase] = useState<Phase>('input')
  const [draft, setDraft] = useState<ParsedAiChecklist | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [settings, setSettings] = useState(() => loadAiSettings())
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (!open) return
    setText('')
    setPhase('input')
    setDraft(null)
    setError('')
    setSaving(false)
    setSettings(loadAiSettings())
  }, [open])

  if (!open) return null

  const savedKey = getKeyForBase(settings.baseUrl)
  const totalItems = draft?.groups.reduce((sum, group) => sum + group.items.length, 0) ?? 0

  const goSettings = () => {
    onClose()
    navigate('/settings/ai')
  }

  const run = async () => {
    const trimmed = text.trim()
    if (!trimmed) {
      setError('请先粘贴需要整理的清单内容')
      return
    }
    if (isLocalMode && !savedKey) {
      setError('请先在「AI 设置」中配置 API Key')
      return
    }

    setError('')
    setPhase('loading')
    const controller = new AbortController()
    abortRef.current = controller
    const timer = window.setTimeout(() => controller.abort(), 90_000)
    try {
      const content = await requestChecklistAi({
        text: trimmed,
        mode: isLocalMode ? 'local' : 'server',
        baseUrl: normalizeBaseUrl(settings.baseUrl),
        model: settings.model.trim() || DEFAULT_MODEL,
        apiKey: savedKey,
        signal: controller.signal,
      })
      setDraft(parseChecklistAiContent(content))
      setPhase('preview')
    } catch (err) {
      if (controller.signal.aborted) {
        setError('AI 整理超时或已取消，请重试')
      } else if (err instanceof ChecklistAiError) {
        setError(err.retryAfter ? `${err.message}（约 ${err.retryAfter} 秒后可重试）` : err.message)
      } else {
        setError('AI 整理失败，请重试')
      }
      setPhase('input')
    } finally {
      window.clearTimeout(timer)
      abortRef.current = null
    }
  }

  const cancelRun = () => {
    abortRef.current?.abort()
    setPhase('input')
    setError('已取消')
  }

  const create = async () => {
    if (!draft || saving) return
    setSaving(true)
    setError('')
    try {
      const created = await checklistRepository.create({
        name: draft.name,
        groups: draft.groups,
      })
      onCreated(created)
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建清单失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="dialog-backdrop" role="presentation" onClick={() => !saving && phase !== 'loading' && onClose()}>
      <div
        className="dialog pl-dialog pl-ai-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="AI 整理"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 className="dialog__title">AI 整理</h2>
        <p className="pl-dialog-text">
          粘贴一段没有格式的清单文本，AI 会识别物品并自动分类。
        </p>

        {phase === 'preview' && draft ? (
          <>
            <label className="pl-field">
              <span>清单名称</span>
              <input
                className="pl-input"
                value={draft.name}
                maxLength={64}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            </label>

            <div className="pl-ai-preview">
              <p className="pl-ai-summary">
                已识别 {draft.groups.length} 个分组 · {totalItems} 件物品
              </p>
              <div className="pl-ai-groups">
                {draft.groups.map((group) => (
                  <section className="pl-ai-group" key={group.id}>
                    <div className="pl-ai-group__head">
                      <strong>{group.name}</strong>
                      <span>{group.items.length} 件</span>
                    </div>
                    <ul>
                      {group.items.map((item) => (
                        <li key={item.id}>
                          <span>{item.name}</span>
                          <span>×{item.qty}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            </div>

            {error && <p className="pl-error">{error}</p>}

            <div className="dialog__actions">
              <button type="button" className="ghost-button" onClick={() => setPhase('input')} disabled={saving}>
                返回修改
              </button>
              <button type="button" className="ghost-button" onClick={() => void run()} disabled={saving}>
                重新识别
              </button>
              <button
                type="button"
                className="primary-button"
                onClick={() => void create()}
                disabled={saving || !draft.name.trim() || totalItems === 0}
              >
                {saving ? '创建中…' : '创建清单'}
              </button>
            </div>
          </>
        ) : (
          <>
            {isLocalMode && !savedKey && (
              <p className="pl-ai-notice">
                还没有配置 AI Key，请先到
                <button type="button" className="link-button" onClick={goSettings}>AI 设置</button>
                填写请求地址、模型和 API Key。
              </p>
            )}

            <p className="pl-ai-notice">
              内容会发送给 SiliconFlow 用于识别，请勿粘贴敏感信息。
            </p>

            <label className="pl-field">
              <span>清单文本</span>
              <textarea
                className="pl-input pl-ai-textarea"
                value={text}
                placeholder={'例如：\n出差三天\n身份证 护照 充电器 笔记本\n袜子3双 内衣两套 牙刷 洗面奶\n名片 合同'}
                onChange={(event) => setText(event.target.value)}
              />
            </label>

            {error && <p className="pl-error">{error}</p>}

            <div className="dialog__actions">
              <button
                type="button"
                className="ghost-button"
                onClick={phase === 'loading' ? cancelRun : onClose}
                disabled={false}
              >
                {phase === 'loading' ? '取消识别' : '取消'}
              </button>
              <button
                type="button"
                className="primary-button"
                onClick={() => void run()}
                disabled={phase === 'loading' || !text.trim()}
              >
                {phase === 'loading' ? '识别中…' : 'AI 识别'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
