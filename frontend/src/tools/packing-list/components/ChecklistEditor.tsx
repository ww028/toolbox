import { useState } from 'react'
import type { Checklist, ChecklistDraft, ChecklistGroup, ChecklistItem } from '../types'
import { newId } from '../utils'
import ConfirmDialog from './ConfirmDialog'

interface Props {
  checklist: Checklist
  saving: boolean
  error?: string
  onSave: (draft: ChecklistDraft) => void
  onCancel: () => void
}

type DeleteTarget =
  | { kind: 'item'; groupId: string; itemId: string; groupName: string; itemName: string }
  | { kind: 'group'; groupId: string; groupName: string; itemCount: number }

function cloneGroups(groups: ChecklistGroup[]): ChecklistGroup[] {
  return groups.map((group) => ({
    ...group,
    items: group.items.map((item) => ({
      ...item,
      qty: item.qty?.trim() || '1',
    })),
  }))
}

function emptyItem(): ChecklistItem {
  return { id: newId(), name: '', qty: '1' }
}

export default function ChecklistEditor({ checklist, saving, error, onSave, onCancel }: Props) {
  const [name, setName] = useState(checklist.name)
  const [groups, setGroups] = useState<ChecklistGroup[]>(() => cloneGroups(checklist.groups))
  const [localError, setLocalError] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null)

  const patchGroup = (groupId: string, patch: Partial<ChecklistGroup>) => {
    setGroups((current) => current.map((group) => (group.id === groupId ? { ...group, ...patch } : group)))
  }

  const patchItem = (groupId: string, itemId: string, patch: Partial<ChecklistItem>) => {
    setGroups((current) => current.map((group) => (
      group.id === groupId
        ? { ...group, items: group.items.map((item) => (item.id === itemId ? { ...item, ...patch } : item)) }
        : group
    )))
  }

  const addGroup = () => {
    setGroups((current) => [...current, { id: newId(), name: '新分组', items: [emptyItem()] }])
  }

  const removeGroup = (groupId: string) => {
    setGroups((current) => current.filter((group) => group.id !== groupId))
  }

  const addItem = (groupId: string) => {
    setGroups((current) => current.map((group) => (
      group.id === groupId ? { ...group, items: [...group.items, emptyItem()] } : group
    )))
  }

  const removeItem = (groupId: string, itemId: string) => {
    setGroups((current) => current.map((group) => (
      group.id === groupId ? { ...group, items: group.items.filter((item) => item.id !== itemId) } : group
    )))
  }

  const submit = () => {
    if (saving) return
    if (!name.trim()) {
      setLocalError('清单名称不能为空')
      return
    }
    if (groups.some((group) => !group.name.trim())) {
      setLocalError('分组名称不能为空')
      return
    }
    if (groups.some((group) => group.items.some((item) => !item.name.trim()))) {
      setLocalError('物品名称不能为空')
      return
    }
    setLocalError('')
    onSave({
      name: name.trim(),
      groups: groups.map((group) => ({
        id: group.id,
        name: group.name.trim(),
        items: group.items.map((item) => ({
          id: item.id,
          name: item.name.trim(),
          qty: item.qty?.trim() || '1',
        })),
      })),
    })
  }

  const confirmDelete = () => {
    if (!deleteTarget) return
    if (deleteTarget.kind === 'item') {
      removeItem(deleteTarget.groupId, deleteTarget.itemId)
    } else {
      removeGroup(deleteTarget.groupId)
    }
    setDeleteTarget(null)
  }

  return (
    <form
      className="pl-editor"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <label className="pl-field">
        <span>清单名称</span>
        <input
          className="pl-input"
          value={name}
          maxLength={64}
          onChange={(event) => setName(event.target.value)}
        />
      </label>

      {groups.map((group, groupIndex) => (
        <section className="pl-edit-group" key={group.id}>
          <div className="pl-edit-group__head">
            <input
              className="pl-input"
              value={group.name}
              aria-label={`第 ${groupIndex + 1} 个分组名称`}
              onChange={(event) => patchGroup(group.id, { name: event.target.value })}
            />
            <button
              type="button"
              className="ghost-button"
              onClick={() => setDeleteTarget({
                kind: 'group',
                groupId: group.id,
                groupName: group.name,
                itemCount: group.items.length,
              })}
            >
              删除分组
            </button>
          </div>

          <div className="pl-edit-items">
            {group.items.map((item, itemIndex) => (
              <div className="pl-edit-item" key={item.id}>
                <div className="pl-edit-item__row">
                  <input
                    className="pl-input pl-edit-item__name"
                    value={item.name}
                    placeholder={`物品 ${itemIndex + 1} 名称`}
                    aria-label={`${group.name}第 ${itemIndex + 1} 个物品名称`}
                    onChange={(event) => patchItem(group.id, item.id, { name: event.target.value })}
                  />
                  <input
                    className="pl-input pl-input--qty"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    step={1}
                    value={item.qty ?? ''}
                    placeholder="数量"
                    aria-label={`${group.name}第 ${itemIndex + 1} 个物品数量`}
                    onChange={(event) => patchItem(group.id, item.id, { qty: event.target.value })}
                  />
                  <button
                    type="button"
                    className="pl-delete-icon"
                    aria-label={`删除物品 ${item.name || itemIndex + 1}`}
                    onClick={() => setDeleteTarget({
                      kind: 'item',
                      groupId: group.id,
                      itemId: item.id,
                      groupName: group.name,
                      itemName: item.name.trim() || `物品 ${itemIndex + 1}`,
                    })}
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        d="M4 7h16M9 7V5h6v2M7 7l1 13h8l1-13M10 11v5M14 11v5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                </div>
              </div>
            ))}
          </div>

          <button type="button" className="ghost-button pl-add-item" onClick={() => addItem(group.id)}>
            添加物品
          </button>
        </section>
      ))}

      <button type="button" className="ghost-button" onClick={addGroup}>
        添加分组
      </button>

      {(localError || error) && <p className="pl-error">{localError || error}</p>}

      <div className="pl-editor__actions">
        <button type="button" className="ghost-button" onClick={onCancel} disabled={saving}>
          取消
        </button>
        <button type="submit" className="primary-button" disabled={saving}>
          {saving ? '保存中…' : '保存清单'}
        </button>
      </div>

      {deleteTarget && (
        <ConfirmDialog
          title={deleteTarget.kind === 'item' ? '删除物品' : '删除分组'}
          message={
            deleteTarget.kind === 'item'
              ? `确定要从「${deleteTarget.groupName}」中删除「${deleteTarget.itemName}」吗？`
              : `确定要删除分组「${deleteTarget.groupName}」及其中 ${deleteTarget.itemCount} 件物品吗？`
          }
          confirmLabel="删除"
          danger
          onCancel={() => setDeleteTarget(null)}
          onConfirm={confirmDelete}
        />
      )}
    </form>
  )
}
