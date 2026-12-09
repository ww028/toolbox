import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ApiError } from '@/lib/api/client'
import CheckItemRow from './components/CheckItemRow'
import ChecklistEditor from './components/ChecklistEditor'
import ChecklistShareDialog from './components/ChecklistShareDialog'
import CompleteDialog from './components/CompleteDialog'
import ConfirmDialog from './components/ConfirmDialog'
import HistoryPanel from './components/HistoryPanel'
import ProgressHeader from './components/ProgressHeader'
import { checklistCapabilities, checklistRepository } from './repository'
import type { Checklist, ChecklistDraft, ChecklistRun } from './types'
import { collectUnchecked, countPacked, formatDateTime } from './utils'
import './style.css'

type Mode = 'view' | 'check' | 'edit'
type Tab = 'items' | 'history'
type ConfirmAction = 'reset' | 'delete' | 'deleteRun'

export default function ChecklistPage() {
  const { id } = useParams()
  const checklistId = Number(id)
  const navigate = useNavigate()
  const location = useLocation()
  const editConsumed = useRef(false)

  const [checklist, setChecklist] = useState<Checklist | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [mode, setMode] = useState<Mode>('view')
  const [tab, setTab] = useState<Tab>('items')
  const [onlyUnchecked, setOnlyUnchecked] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [completeOpen, setCompleteOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null)
  const [deleteRunTarget, setDeleteRunTarget] = useState<ChecklistRun | null>(null)
  const [runs, setRuns] = useState<ChecklistRun[] | null>(null)
  const [runsLoading, setRunsLoading] = useState(false)
  const [runsError, setRunsError] = useState('')

  const saveTimer = useRef<number | undefined>(undefined)
  const pendingChecked = useRef<Record<string, boolean> | null>(null)

  const load = useCallback(async () => {
    if (!Number.isFinite(checklistId) || checklistId <= 0) {
      setError('清单不存在')
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      setChecklist(await checklistRepository.get(checklistId))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '加载清单失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }, [checklistId])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!checklist || editConsumed.current) return
    const state = location.state as { startInEdit?: boolean } | null
    if (!state?.startInEdit) return
    editConsumed.current = true
    setMode('edit')
    setNotice('清单已创建，可按需删除不需要的物品或添加自己的物品，保存后开始检查。')
    navigate(location.pathname, { replace: true, state: null })
  }, [checklist, location, navigate])

  useEffect(() => () => window.clearTimeout(saveTimer.current), [])

  const loadRuns = useCallback(async () => {
    setRunsLoading(true)
    setRunsError('')
    try {
      setRuns(await checklistRepository.listRuns(checklistId))
    } catch (err) {
      setRunsError(err instanceof ApiError ? err.message : '加载历史记录失败')
    } finally {
      setRunsLoading(false)
    }
  }, [checklistId])

  useEffect(() => {
    if (tab === 'history' && runs === null) void loadRuns()
  }, [tab, runs, loadRuns])

  const flushState = useCallback(async (idToSave: number) => {
    const pending = pendingChecked.current
    if (!pending) return
    pendingChecked.current = null
    try {
      const saved = await checklistRepository.saveState(idToSave, pending)
      setChecklist((prev) => (
        prev
          ? { ...prev, startedAt: prev.startedAt ?? saved.startedAt, updatedAt: saved.updatedAt }
          : saved
      ))
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : '勾选状态保存失败，请检查网络后重试')
    }
  }, [])

  const toggleItem = (itemId: string) => {
    if (!checklist) return
    const checked = { ...checklist.checked, [itemId]: !checklist.checked[itemId] }
    setChecklist({
      ...checklist,
      checked,
      packedCount: countPacked(checklist.groups, checked),
      startedAt: checklist.startedAt ?? new Date().toISOString(),
    })
    setSaveError('')
    pendingChecked.current = checked
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      void flushState(checklist.id)
    }, 300)
  }

  const startCheck = async () => {
    if (!checklist || checklist.itemCount === 0 || saving) return
    setSaving(true)
    setSaveError('')
    setNotice('')
    try {
      if (!checklist.startedAt) {
        const saved = await checklistRepository.saveState(checklist.id, checklist.checked)
        setChecklist((prev) => (prev ? { ...prev, startedAt: saved.startedAt } : saved))
      }
      setOnlyUnchecked(false)
      setMode('check')
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : '开始检查失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  const saveDraft = async (draft: ChecklistDraft) => {
    if (!checklist || saving) return
    setSaving(true)
    setSaveError('')
    setNotice('')
    try {
      const saved = await checklistRepository.update(checklist.id, draft, checklist.revision)
      setChecklist(saved)
      setMode('view')
      setNotice('清单已保存')
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : '保存失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  const confirmActionNow = async () => {
    if (!checklist || saving) return
    setSaving(true)
    setSaveError('')
    try {
      if (confirmAction === 'reset') {
        await checklistRepository.resetState(checklist.id)
        setChecklist(await checklistRepository.get(checklist.id))
        setMode('view')
        setOnlyUnchecked(false)
        setNotice('已重置本次勾选')
      } else if (confirmAction === 'delete') {
        await checklistRepository.remove(checklist.id)
        navigate('/tools/packing-list')
        return
      } else if (confirmAction === 'deleteRun' && deleteRunTarget) {
        await checklistRepository.removeRun(checklist.id, deleteRunTarget.id)
        setRuns((prev) => prev?.filter((run) => run.id !== deleteRunTarget.id) ?? null)
        setNotice('历史记录已删除')
      }
      setConfirmAction(null)
      setDeleteRunTarget(null)
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : '操作失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  const completeCheck = async () => {
    if (!checklist || saving) return
    setSaving(true)
    setSaveError('')
    try {
      const run = await checklistRepository.complete(checklist.id)
      setChecklist(await checklistRepository.get(checklist.id))
      setRuns((prev) => (prev ? [run, ...prev] : null))
      setCompleteOpen(false)
      setMode('view')
      setOnlyUnchecked(false)
      setNotice('已保存本次检查记录')
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : '完成检查失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  const uncheckedItems = useMemo(
    () => (checklist ? collectUnchecked(checklist.groups, checklist.checked) : []),
    [checklist],
  )

  const visibleGroups = useMemo(() => {
    if (!checklist) return []
    if (mode !== 'check' || !onlyUnchecked) return checklist.groups
    return checklist.groups
      .map((group) => ({ ...group, items: group.items.filter((item) => !checklist.checked[item.id]) }))
      .filter((group) => group.items.length > 0)
  }, [checklist, mode, onlyUnchecked])

  if (loading) {
    return <section className="page page--wide pl-page"><p className="pl-empty">正在加载清单…</p></section>
  }

  if (!checklist) {
    return (
      <section className="page page--wide pl-page">
        <p className="pl-empty">{error || '清单不存在'}</p>
        <Link to="/tools/packing-list" className="link-button">← 返回清单库</Link>
      </section>
    )
  }

  const total = checklist.itemCount
  const packed = checklist.packedCount

  return (
    <section className={`page page--wide pl-page pl-detail${mode === 'check' && tab === 'items' ? ' is-checking' : ''}`}>
      <div className="pl-detail__top">
        <Link to="/tools/packing-list" className="pl-back">← 返回清单库</Link>
        <div className="pl-detail__heading">
          <div>
            <h1 className="page__title">{checklist.name}</h1>
            <p className="page__subtitle">
              {total} 件物品 · {checklist.groups.length} 个分组
              {checklist.lastRun && ` · 上次检查 ${formatDateTime(checklist.lastRun.completedAt)}`}
            </p>
          </div>
          {mode !== 'edit' && tab === 'items' && (
            <div className="pl-detail__actions">
              {checklistCapabilities.canShare && (
                <button type="button" className="ghost-button" onClick={() => setShareOpen(true)}>
                  分享
                </button>
              )}
              <button type="button" className="ghost-button" onClick={() => setConfirmAction('delete')}>
                删除
              </button>
            </div>
          )}
        </div>

        {mode !== 'edit' && (
          <div className="pl-tabs" role="tablist" aria-label="清单视图">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'items'}
              className={`pl-tab${tab === 'items' ? ' is-active' : ''}`}
              onClick={() => { setTab('items'); if (mode === 'check') setMode('view') }}
            >
              清单
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'history'}
              className={`pl-tab${tab === 'history' ? ' is-active' : ''}`}
              onClick={() => { setTab('history'); if (mode === 'check') setMode('view') }}
            >
              历史
            </button>
          </div>
        )}
      </div>

      {notice && <p className="pl-notice">{notice}</p>}
      {saveError && <p className="pl-notice is-error">{saveError}</p>}

      {tab === 'history' ? (
        <HistoryPanel
          runs={runs}
          loading={runsLoading}
          error={runsError}
          onDelete={(run) => { setDeleteRunTarget(run); setConfirmAction('deleteRun') }}
        />
      ) : mode === 'edit' ? (
        <ChecklistEditor
          checklist={checklist}
          saving={saving}
          error={saveError}
          onSave={(draft) => void saveDraft(draft)}
          onCancel={() => { setMode('view'); setSaveError('') }}
        />
      ) : (
        <>
          {mode === 'check' && (
            <ProgressHeader
              total={total}
              packed={packed}
              onlyUnchecked={onlyUnchecked}
              onToggleFilter={() => setOnlyUnchecked((value) => !value)}
              onReset={() => setConfirmAction('reset')}
            />
          )}

          {mode === 'view' && (
            <div className="pl-summary">
              <div className="pl-summary__stats">
                <span className="pl-summary__value">{total}</span>
                <span className="pl-summary__label">件物品</span>
                {checklist.startedAt && (
                  <>
                    <span className="pl-summary__value">{packed}</span>
                    <span className="pl-summary__label">已带</span>
                  </>
                )}
              </div>
              {checklist.startedAt ? (
                <p className="pl-summary__hint">上次检查还未完成，点击「继续检查」接着勾选。</p>
              ) : checklist.lastRun ? (
                <p className="pl-summary__hint">
                  上次检查 {checklist.lastRun.uncheckedCount > 0
                    ? `还有 ${checklist.lastRun.uncheckedCount} 件未带`
                    : '全部带齐'}
                  。
                </p>
              ) : (
                <p className="pl-summary__hint">出行前逐项勾选，完成时会集中列出未带物品。</p>
              )}
              <div className="pl-summary__actions">
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => void startCheck()}
                  disabled={saving || total === 0}
                >
                  {saving ? '准备中…' : checklist.startedAt ? '继续检查' : '开始检查'}
                </button>
                <button
                  type="button"
                  className="ghost-button"
                  onClick={() => { setSaveError(''); setMode('edit') }}
                >
                  编辑清单
                </button>
                {total === 0 && (
                  <span className="pl-summary__hint">先进入编辑添加物品，再开始检查。</span>
                )}
              </div>
            </div>
          )}

          {visibleGroups.length === 0 && total > 0 && (
            <p className="pl-empty">没有未带物品，全部带齐了。</p>
          )}

          {visibleGroups.map((group) => (
            <section className="pl-group" key={group.id}>
              <div className="pl-group__head">
                <h2>{group.name}</h2>
                <span>{group.items.length} 件</span>
              </div>
              {group.items.length === 0 && <p className="pl-empty">这个分组还没有物品。</p>}
              {mode === 'check' ? (
                <div className="pl-check-list">
                  {group.items.map((item) => (
                    <CheckItemRow
                      key={item.id}
                      item={item}
                      checked={Boolean(checklist.checked[item.id])}
                      onToggle={toggleItem}
                    />
                  ))}
                </div>
              ) : (
                <ul className="pl-static-list">
                  {group.items.map((item) => (
                    <li key={item.id} className="pl-static-item">
                      <span className="pl-static-name">
                        {item.name}
                        {item.qty && <span className="pl-qty">×{item.qty}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}

          {mode === 'check' && (
            <div className="pl-check-bar">
              <span>已带 {packed} / {total}</span>
              <button
                type="button"
                className="primary-button"
                disabled={saving || total === 0}
                onClick={() => setCompleteOpen(true)}
              >
                完成本次检查
              </button>
            </div>
          )}
        </>
      )}

      {shareOpen && (
        <ChecklistShareDialog
          checklist={checklist}
          onClose={() => setShareOpen(false)}
          onNotice={setNotice}
        />
      )}

      {completeOpen && (
        <CompleteDialog
          total={total}
          packed={packed}
          unchecked={uncheckedItems}
          busy={saving}
          onCancel={() => setCompleteOpen(false)}
          onConfirm={() => void completeCheck()}
        />
      )}

      {confirmAction && (
        <ConfirmDialog
          title={
            confirmAction === 'reset'
              ? '重置本次勾选'
              : confirmAction === 'delete'
                ? '删除清单'
                : '删除历史记录'
          }
          message={
            confirmAction === 'reset'
              ? '重置会清空当前勾选，不会保存本次检查记录。'
              : confirmAction === 'delete'
                ? '删除后清单和全部历史记录都会丢失，无法恢复。'
                : '删除后这条历史记录无法恢复。'
          }
          confirmLabel={confirmAction === 'reset' ? '重置' : '删除'}
          danger
          busy={saving}
          onCancel={() => { setConfirmAction(null); setDeleteRunTarget(null) }}
          onConfirm={() => void confirmActionNow()}
        />
      )}
    </section>
  )
}
