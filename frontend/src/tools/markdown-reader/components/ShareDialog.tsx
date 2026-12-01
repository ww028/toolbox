import { useEffect, useState } from 'react'
import { createShare, revokeShare } from '@/lib/api/share'
import type { FileSummary } from '@/lib/repo'

interface Props {
  item: FileSummary
  onClose: () => void
  onNotice: (text: string, tone: 'ok' | 'warn') => void
}

/** 生成只读链接：再次打开会轮换令牌，旧链接立即失效 */
export function ShareDialog({ item, onClose, onNotice }: Props) {
  const [link, setLink] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let alive = true
    createShare(item.id)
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
  }, [item.id])

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      onNotice('链接已复制', 'ok')
    } catch {
      onNotice('复制失败，请手动选中链接复制', 'warn')
    }
  }

  const handleRevoke = async () => {
    try {
      await revokeShare(item.id)
      onNotice('已撤销共享链接', 'ok')
      onClose()
    } catch (err) {
      onNotice(err instanceof Error ? err.message : '撤销失败', 'warn')
    }
  }

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" onClick={(event) => event.stopPropagation()}>
        <h2 className="dialog__title">共享《{item.title}》</h2>
        <p className="dialog__hint">
          拿到链接的人无需登录即可只读查看。每次点击分享都会生成新链接，旧链接立即失效。
        </p>

        {loading && <div className="dialog__hint">正在生成链接…</div>}
        {error && <div className="dialog__hint">{error}</div>}

        {link && (
          <input className="dialog__input" readOnly value={link} onFocus={(e) => e.target.select()} />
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
