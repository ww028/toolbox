import { useEffect, useState } from 'react'
import { createChecklistShare, revokeChecklistShare } from '@/lib/api/checklists'
import type { Checklist } from '../types'

interface Props {
  checklist: Checklist
  onClose: () => void
  onNotice: (text: string) => void
}

/** 生成清单只读链接；再次打开会轮换令牌，旧链接立即失效 */
export default function ChecklistShareDialog({ checklist, onClose, onNotice }: Props) {
  const [link, setLink] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let alive = true
    createChecklistShare(checklist.id)
      .then((share) => {
        if (alive) setLink(`${window.location.origin}${share.path}`)
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : '生成链接失败')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [checklist.id])

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      onNotice('链接已复制')
    } catch {
      onNotice('复制失败，请手动选中链接复制')
    }
  }

  const handleRevoke = async () => {
    try {
      await revokeChecklistShare(checklist.id)
      onNotice('已撤销分享链接')
      onClose()
    } catch (err) {
      onNotice(err instanceof Error ? err.message : '撤销失败')
    }
  }

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" onClick={(event) => event.stopPropagation()}>
        <h2 className="dialog__title">分享《{checklist.name}》</h2>
        <p className="dialog__hint">
          拿到链接的人无需登录即可只读查看清单定义；再次打开分享会生成新链接，旧链接立即失效。
        </p>

        {loading && <div className="dialog__hint">正在生成链接…</div>}
        {error && <div className="dialog__hint">{error}</div>}

        {link && (
          <input className="dialog__input" readOnly value={link} onFocus={(event) => event.target.select()} />
        )}

        <div className="dialog__actions">
          <button type="button" className="link-button" onClick={onClose}>
            关闭
          </button>
          {link && (
            <>
              <button type="button" className="link-button" onClick={() => void handleRevoke()}>
                撤销链接
              </button>
              <button type="button" className="primary-button" onClick={() => void handleCopy()}>
                {copied ? '已复制' : '复制链接'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
