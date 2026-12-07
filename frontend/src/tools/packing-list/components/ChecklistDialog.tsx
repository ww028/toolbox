import { useEffect, useState } from 'react'
import { ApiError } from '@/lib/api/client'
import { checklistRepository } from '../repository'
import { CHECKLIST_TEMPLATES, groupsFromTemplate } from '../templates'
import type { Checklist, ChecklistGroup } from '../types'

interface Props {
  open: boolean
  onClose: () => void
  onCreated: (checklist: Checklist) => void
}

export default function ChecklistDialog({ open, onClose, onCreated }: Props) {
  const [name, setName] = useState('')
  const [templateId, setTemplateId] = useState('blank')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setName('')
    setTemplateId('blank')
    setError('')
  }, [open])

  if (!open) return null

  const chooseTemplate = (id: string) => {
    setTemplateId(id)
    const template = CHECKLIST_TEMPLATES.find((item) => item.id === id)
    if (!template) return
    const trimmed = name.trim()
    const isTemplateName = CHECKLIST_TEMPLATES.some((item) => item.name === trimmed)
    if (!trimmed || isTemplateName) setName(template.name)
  }

  const submit = async () => {
    if (!name.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const template = CHECKLIST_TEMPLATES.find((item) => item.id === templateId)
      const groups: ChecklistGroup[] = template ? groupsFromTemplate(template) : []
      const created = await checklistRepository.create({ name, groups })
      onCreated(created)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '创建失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="dialog-backdrop" role="presentation" onClick={() => !busy && onClose()}>
      <div
        className="dialog pl-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="新建清单"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 className="dialog__title">新建清单</h2>
        <p className="pl-dialog-text">先选一个场景模板，或从空白清单开始。</p>

        <label className="pl-field">
          <span>清单名称</span>
          <input
            className="pl-input"
            value={name}
            maxLength={64}
            placeholder="例如：十一露营"
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void submit()
            }}
          />
        </label>

        <div className="pl-template-list" role="group" aria-label="场景模板">
          <button
            type="button"
            className={`pl-template${templateId === 'blank' ? ' is-active' : ''}`}
            aria-pressed={templateId === 'blank'}
            onClick={() => chooseTemplate('blank')}
          >
            <strong>空白清单</strong>
            <span>自己添加分组与物品</span>
          </button>
          {CHECKLIST_TEMPLATES.map((template) => (
            <button
              key={template.id}
              type="button"
              className={`pl-template${templateId === template.id ? ' is-active' : ''}`}
              aria-pressed={templateId === template.id}
              onClick={() => chooseTemplate(template.id)}
            >
              <strong>{template.name}</strong>
              <span>{template.description}</span>
            </button>
          ))}
        </div>

        {error && <p className="pl-error">{error}</p>}

        <div className="dialog__actions">
          <button type="button" className="ghost-button" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button type="button" className="primary-button" onClick={() => void submit()} disabled={busy || !name.trim()}>
            {busy ? '创建中…' : '创建清单'}
          </button>
        </div>
      </div>
    </div>
  )
}
