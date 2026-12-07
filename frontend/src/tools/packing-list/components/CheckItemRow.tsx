import type { ChecklistItem } from '../types'

interface Props {
  item: ChecklistItem
  checked: boolean
  onToggle: (itemId: string) => void
}

export default function CheckItemRow({ item, checked, onToggle }: Props) {
  return (
    <button
      type="button"
      className={`pl-check-row${checked ? ' is-checked' : ''}`}
      aria-pressed={checked}
      onClick={() => onToggle(item.id)}
    >
      <span className={`pl-check-box${checked ? ' is-checked' : ''}`} aria-hidden="true">
        {checked ? '✓' : ''}
      </span>
      <span className="pl-check-body">
        <span className="pl-check-name">
          {item.name}
          {item.qty && <span className="pl-qty">×{item.qty}</span>}
        </span>
      </span>
      <span className="pl-check-state">{checked ? '已带' : '未带'}</span>
    </button>
  )
}
