import { Link } from 'react-router-dom'
import type { Checklist } from '../types'
import { formatDateTime } from '../utils'

export default function ChecklistCard({ checklist }: { checklist: Checklist }) {
  const started = Boolean(checklist.startedAt)
  const percent = checklist.itemCount > 0 ? Math.round((checklist.packedCount / checklist.itemCount) * 100) : 0

  return (
    <Link to={`/tools/packing-list/${checklist.id}`} className="pl-card">
      <div className="pl-card__head">
        <strong className="pl-card__title">{checklist.name}</strong>
        <span className="pl-card__count">{checklist.itemCount} 件物品</span>
      </div>

      {started ? (
        <>
          <div className="pl-card__progress">
            <span>检查中 · 已带 {checklist.packedCount}/{checklist.itemCount}</span>
            <span>{percent}%</span>
          </div>
          <div className="pl-progress-track" aria-hidden="true">
            <span className="pl-progress-fill" style={{ width: `${percent}%` }} />
          </div>
          <span className="pl-card__hint">继续检查 →</span>
        </>
      ) : checklist.lastRun ? (
        <>
          <p className="pl-card__hint">
            上次检查 {formatDateTime(checklist.lastRun.completedAt)} · 已带 {checklist.lastRun.packed}/{checklist.lastRun.total}
          </p>
          <p className={`pl-card__badge${checklist.lastRun.uncheckedCount > 0 ? ' is-warn' : ''}`}>
            {checklist.lastRun.uncheckedCount > 0 ? `上次未带 ${checklist.lastRun.uncheckedCount} 件` : '上次全部带齐'}
          </p>
        </>
      ) : (
        <p className="pl-card__hint">还没有检查记录，打开清单开始第一次检查。</p>
      )}
    </Link>
  )
}
