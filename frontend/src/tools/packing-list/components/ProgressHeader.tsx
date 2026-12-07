interface Props {
  total: number
  packed: number
  onlyUnchecked: boolean
  onToggleFilter: () => void
  onReset: () => void
}

export default function ProgressHeader({ total, packed, onlyUnchecked, onToggleFilter, onReset }: Props) {
  const percent = total > 0 ? Math.round((packed / total) * 100) : 0

  return (
    <div className="pl-progress">
      <div className="pl-progress__head">
        <strong>
          已带 {packed} / {total}
        </strong>
        <span>{percent}%</span>
      </div>
      <div className="pl-progress-track" aria-hidden="true">
        <span className="pl-progress-fill" style={{ width: `${percent}%` }} />
      </div>
      <div className="pl-progress__actions">
        <button
          type="button"
          className={`ghost-button${onlyUnchecked ? ' is-active' : ''}`}
          aria-pressed={onlyUnchecked}
          onClick={onToggleFilter}
        >
          {onlyUnchecked ? '显示全部' : '只看未带'}
        </button>
        <button type="button" className="ghost-button" onClick={onReset}>
          重置
        </button>
      </div>
    </div>
  )
}
