import { useEffect, useRef, useState } from 'react'

interface Props {
  initialTitle: string
  filename: string
  busy?: boolean
  onCancel: () => void
  onSubmit: (title: string) => void
}

export function RenameDialog({ initialTitle, filename, busy = false, onCancel, onSubmit }: Props) {
  const [title, setTitle] = useState(initialTitle)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  const trimmed = title.trim()
  const invalid = trimmed.length === 0 || trimmed.length > 200

  return (
    <div className="dialog-backdrop" onMouseDown={onCancel}>
      <form
        className="dialog"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault()
          if (!invalid && !busy) onSubmit(trimmed)
        }}
      >
        <h2 className="dialog__title">重命名</h2>
        <p className="dialog__hint">{filename}</p>
        <input
          ref={inputRef}
          className="dialog__input"
          value={title}
          maxLength={200}
          onChange={(event) => setTitle(event.target.value)}
        />
        <div className="dialog__actions">
          <button type="button" className="ghost-button" onClick={onCancel}>
            取消
          </button>
          <button type="submit" className="primary-button" disabled={invalid || busy}>
            {busy ? '保存中…' : '保存'}
          </button>
        </div>
      </form>
    </div>
  )
}
