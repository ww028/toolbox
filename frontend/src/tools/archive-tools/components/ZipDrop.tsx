import { useEffect, useRef, useState } from 'react'

interface Props {
  accept?: string
  label: string
  hint?: string
  disabled?: boolean
  allowFolder?: boolean
  onFiles: (files: File[]) => void
}

export default function ZipDrop({
  accept,
  label,
  hint,
  disabled = false,
  allowFolder = false,
  onFiles,
}: Props) {
  const fileRef = useRef<HTMLInputElement>(null)
  const folderRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    if (!folderRef.current) return
    folderRef.current.setAttribute('webkitdirectory', '')
    folderRef.current.setAttribute('directory', '')
  }, [])

  const pick = (files: FileList | null) => {
    if (!files?.length) return
    onFiles(Array.from(files))
  }

  return (
    <div
      className={`zip-drop${dragging ? ' is-dragging' : ''}${disabled ? ' is-disabled' : ''}`}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled}
      onClick={() => {
        if (!disabled) fileRef.current?.click()
      }}
      onKeyDown={(event) => {
        if (disabled) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          fileRef.current?.click()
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
        ref={fileRef}
        type="file"
        accept={accept}
        multiple
        className="zip-drop__input"
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => {
          pick(event.target.files)
          event.target.value = ''
        }}
      />
      {allowFolder && (
        <input
          ref={folderRef}
          type="file"
          multiple
          className="zip-drop__input"
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => {
            pick(event.target.files)
            event.target.value = ''
          }}
        />
      )}
      <span className="zip-drop__icon" aria-hidden>
        +
      </span>
      <span className="zip-drop__title">{label}</span>
      {hint && <span className="zip-drop__hint">{hint}</span>}
      {allowFolder && (
        <span className="zip-drop__actions">
          <button
            type="button"
            className="ghost-button"
            disabled={disabled}
            onClick={(event) => {
              event.stopPropagation()
              folderRef.current?.click()
            }}
          >
            选择文件夹
          </button>
        </span>
      )}
    </div>
  )
}
