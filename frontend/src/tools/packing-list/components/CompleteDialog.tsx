import type { UncheckedItem } from '../types'
import ConfirmDialog from './ConfirmDialog'

interface Props {
  total: number
  packed: number
  unchecked: UncheckedItem[]
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}

export default function CompleteDialog({ total, packed, unchecked, busy, onCancel, onConfirm }: Props) {
  return (
    <ConfirmDialog
      title="完成本次检查"
      confirmLabel="确认完成"
      busy={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      <p className="pl-complete-summary">
        已带 {packed} / {total}
        {unchecked.length > 0 ? `，还有 ${unchecked.length} 件未带` : '，全部带齐'}
      </p>
      {unchecked.length > 0 && (
        <ul className="pl-unchecked-list">
          {unchecked.map((item) => (
            <li key={`${item.groupName}-${item.itemName}`}>
              <span className="pl-unchecked-group">{item.groupName}</span>
              <span>
                {item.itemName}
                {item.qty ? ` ×${item.qty}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="pl-dialog-text">完成后会保存本次记录，并清空当前勾选，方便下次出行重新检查。</p>
    </ConfirmDialog>
  )
}
