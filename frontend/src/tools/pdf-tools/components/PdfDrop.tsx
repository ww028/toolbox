import { useRef, useState } from 'react'

interface Props {
  accept: string
  multiple?: boolean
  label: string
  hint?: string
  disabled?: boolean
  onFiles: (files: File[]) => void
}

export default function PdfDrop({
  accept,
  multiple = false,
  label,
  hint,
  disabled = false,
  onFiles,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)

  const pick = (files: FileList | null) => {
    if (!files?.length) return
    onFiles(Array.from(files))
  }

  return (
    <div
      className={`pdf-drop${dragging ? ' is-dragging' : ''}${disabled ? ' is-disabled' : ''}`}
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
        accept={accept}
        multiple={multiple}
        className="pdf-drop__input"
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => {
          pick(event.target.files)
          event.target.value = ''
        }}
      />
      <span className="pdf-drop__icon" aria-hidden>
        +
      </span>
      <span className="pdf-drop__title">{label}</span>
      {hint && <span className="pdf-drop__hint">{hint}</span>}
    </div>
  )
}
