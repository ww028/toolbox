import { Link } from 'react-router-dom'
import { repo } from '@/lib/repo'
import type { FileSummary } from '@/lib/repo'

interface Props {
  items: FileSummary[]
  onDelete: (item: FileSummary) => void
  onRename: (item: FileSummary) => void
  onShare?: (item: FileSummary) => void
}

export function FileTable({ items, onDelete, onRename, onShare }: Props) {
  return (
    <div className="file-table">
      <div className="file-table__head">
        <span>标题</span>
        <span>文件</span>
        <span>大小</span>
        <span>更新时间</span>
        <span>操作</span>
      </div>

      {items.map((item) => (
        <div key={item.id} className="file-table__row">
          <Link to={`/tools/markdown-reader/${item.id}`} className="file-table__title">
            {item.title}
          </Link>
          <span className="file-table__meta" title={item.filename}>
            {item.filename}
          </span>
          <span className="file-table__meta">{formatSize(item.size)}</span>
          <span className="file-table__meta">{formatTime(item.updatedAt)}</span>
          <span className="file-table__actions">
            <Link to={`/tools/markdown-reader/${item.id}`} className="link-button">
              阅读
            </Link>
            <button type="button" className="link-button" onClick={() => onRename(item)}>
              改名
            </button>
            {onShare && (
              <button type="button" className="link-button" onClick={() => onShare(item)}>
                分享
              </button>
            )}
            <button
              type="button"
              className="link-button"
              onClick={() => void repo.downloadFile(item.id, item.filename)}
            >
              下载
            </button>
            <button type="button" className="link-button link-button--danger" onClick={() => onDelete(item)}>
              删除
            </button>
          </span>
        </div>
      ))}
    </div>
  )
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '-'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
