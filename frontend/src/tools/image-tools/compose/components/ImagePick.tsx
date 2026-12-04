import { useRef, useState } from 'react'

interface Props {
  multiple?: boolean
  label: string
  hint?: string
  disabled?: boolean
  onFiles: (files: File[]) => void
}

export default function ImagePick({ multiple = false, label, hint, disabled = false, onFiles }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)

  const pick = (files: FileList | null) => {
    if (!files?.length) return
    onFiles(Array.from(files))
  }

  return (
    <div
      className={`ic-drop${dragging ? ' is-dragging' : ''}${disabled ? ' is-disabled' : ''}`}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled}
      onClick={() => {
        if (!disabled) inputRef.current?.click()
      }}
      onKeyDown={(event) => {
        if (disabled) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          inputRef.current?.click()
        }
      }}
      onDragOver={(event) => {
        event.preventDefault()
        if (!disabled) setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault()
        setDragging(false)
        if (!disabled) pick(event.dataTransfer.files)
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        multiple={multiple}
        className="ic-drop__input"
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => {
          pick(event.target.files)
          event.target.value = ''
        }}
      />
      <span className="ic-drop__icon" aria-hidden>
        +
      </span>
      <span className="ic-drop__title">{label}</span>
      {hint && <span className="ic-drop__hint">{hint}</span>}
    </div>
  )
}
