import { useState } from 'react'
import type { ChecklistRun } from '../types'
import { formatDateTime } from '../utils'

interface Props {
  runs: ChecklistRun[] | null
  loading: boolean
  error?: string
  onDelete: (run: ChecklistRun) => void
}

export default function HistoryPanel({ runs, loading, error, onDelete }: Props) {
  const [expanded, setExpanded] = useState<number | null>(null)

  if (loading) return <p className="pl-empty">正在加载历史记录…</p>
  if (error) return <p className="pl-error">{error}</p>
  if (!runs || runs.length === 0) {
    return <p className="pl-empty">还没有完成过检查。完成一次检查后，这里会保留当次的未带物品。</p>
  }

  return (
    <div className="pl-history">
      {runs.map((run) => {
        const open = expanded === run.id
        return (
          <section className="pl-run" key={run.id}>
            <div className="pl-run__head">
              <button
                type="button"
                className="pl-run__summary"
                aria-expanded={open}
                onClick={() => setExpanded(open ? null : run.id)}
              >
                <strong>{formatDateTime(run.completedAt)}</strong>
                <span>
                  已带 {run.packed} / {run.total}
                  {run.uncheckedCount > 0 ? ` · 未带 ${run.uncheckedCount} 件` : ' · 全部带齐'}
                </span>
              </button>
              <button type="button" className="pl-icon-button" onClick={() => onDelete(run)}>
                删除
              </button>
            </div>
            {open && (
              run.unchecked.length > 0 ? (
                <ul className="pl-unchecked-list">
                  {run.unchecked.map((item) => (
                    <li key={`${item.groupName}-${item.itemName}`}>
                      <span className="pl-unchecked-group">{item.groupName}</span>
                      <span>
                        {item.itemName}
                        {item.qty ? ` ×${item.qty}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="pl-run__ok">当次全部带齐。</p>
              )
            )}
          </section>
        )
      })}
    </div>
  )
}
