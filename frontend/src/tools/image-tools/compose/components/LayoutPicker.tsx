import type { CollageLayout } from '../layouts'

interface Props {
  layouts: CollageLayout[]
  value: string
  label?: string
  disabled?: boolean
  onChange: (id: string) => void
}

/** 拼接与切图共用的行分布方案选择器 */
export default function LayoutPicker({ layouts, value, label = '拼接方案', disabled = false, onChange }: Props) {
  if (layouts.length === 0) return null
  return (
    <div className="ic-layout-section">
      <span className="ic-option-label">{label}</span>
      <div className="ic-layouts" role="group" aria-label={label}>
        {layouts.map((option) => (
          <button
            key={option.id}
            type="button"
            className={`ic-layout${value === option.id ? ' is-active' : ''}`}
            aria-pressed={value === option.id}
            disabled={disabled}
            onClick={() => onChange(option.id)}
          >
            <span className="ic-layout__preview" aria-hidden>
              {option.counts.map((count, row) => (
                <span key={row} className="ic-layout__row">
                  {Array.from({ length: count }, (_, column) => <i key={column} />)}
                </span>
              ))}
            </span>
            <span className="ic-layout__name">{option.name}</span>
            <span className="ic-layout__count">{option.counts.join(' + ')}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
