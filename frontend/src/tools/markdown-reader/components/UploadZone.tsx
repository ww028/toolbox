import { useRef, useState } from 'react'

interface Props {
  onFiles: (files: File[]) => void
  busy?: boolean
}

const ACCEPT = '.md,.markdown,.mdown,.txt'

export function UploadZone({ onFiles, busy = false }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)

  const pick = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return
    onFiles(Array.from(fileList))
    if (inputRef.current) inputRef.current.value = ''
  }

  return (
    <div
      className={`upload-zone${dragging ? ' is-dragging' : ''}${busy ? ' is-busy' : ''}`}
      role="button"
      tabIndex={0}
      onClick={() => !busy && inputRef.current?.click()}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') inputRef.current?.click()
      }}
      onDragEnter={(event) => {
        event.preventDefault()
        depth.current += 1
        setDragging(true)
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => {
        event.preventDefault()
        depth.current -= 1
        if (depth.current <= 0) {
          depth.current = 0
          setDragging(false)
        }
      }}
      onDrop={(event) => {
        event.preventDefault()
        depth.current = 0
        setDragging(false)
        if (busy) return
        pick(event.dataTransfer.files)
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        multiple
        className="upload-zone__input"
        onChange={(event) => pick(event.target.files)}
      />
      <div className="upload-zone__icon">↑</div>
      <div className="upload-zone__title">
        {busy ? '正在上传…' : '把 Markdown 文件拖到这里，或点击选择'}
      </div>
      <div className="upload-zone__hint">支持 .md / .markdown / .mdown / .txt，单文件不超过 10MB</div>
    </div>
  )
}
