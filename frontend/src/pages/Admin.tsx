import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '@/lib/auth'
import { formatBytes } from '@/lib/format'
import {
  addAllowlist,
  deleteAllowlist,
  listAccounts,
  listAllowlist,
  patchAccount,
  type AdminAccount,
  type AllowlistView,
} from '@/lib/api/admin'

/** 用量的颜色档位：低于 70% 正常，70~90 提醒，超过 90 告警 */
function levelOf(used: number, quota: number): 'ok' | 'warn' | 'danger' {
  if (quota <= 0) return 'ok'
  const ratio = used / quota
  if (ratio >= 0.9) return 'danger'
  if (ratio >= 0.7) return 'warn'
  return 'ok'
}

export default function AdminPage() {
  const { me } = useAuth()
  const [items, setItems] = useState<AdminAccount[]>([])
  const [total, setTotal] = useState(0)
  const [keyword, setKeyword] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState('')
  const [drafts, setDrafts] = useState<Record<string, number>>({})

  const [allow, setAllow] = useState<AllowlistView | null>(null)
  const [allowValue, setAllowValue] = useState('')
  const [allowBusy, setAllowBusy] = useState(false)
  const [allowError, setAllowError] = useState('')

  const load = useCallback(async (q: string) => {
    setLoading(true)
    setError('')
    try {
      const page = await listAccounts({ q, pageSize: 100 })
      setItems(page.items)
      setTotal(page.total)
      setDrafts({})
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (me?.role === 'admin') void load('')
  }, [me?.role, load])

  const loadAllow = useCallback(async () => {
    setAllowError('')
    try {
      setAllow(await listAllowlist())
    } catch (err) {
      setAllowError(err instanceof Error ? err.message : '白名单加载失败')
    }
  }, [])

  useEffect(() => {
    if (me?.role === 'admin') void loadAllow()
  }, [me?.role, loadAllow])

  const submitAllow = async () => {
    const value = allowValue.trim()
    if (!value || allowBusy) return
    setAllowBusy(true)
    setAllowError('')
    try {
      await addAllowlist(value)
      setAllowValue('')
      await loadAllow()
    } catch (err) {
      setAllowError(err instanceof Error ? err.message : '添加失败')
    } finally {
      setAllowBusy(false)
    }
  }

  const removeAllow = async (id: number) => {
    setAllowBusy(true)
    setAllowError('')
    try {
      await deleteAllowlist(id)
      await loadAllow()
    } catch (err) {
      setAllowError(err instanceof Error ? err.message : '删除失败')
    } finally {
      setAllowBusy(false)
    }
  }

  const save = async (account: AdminAccount) => {
    const value = drafts[account.uid]
    if (value == null) return
    setSaving(account.uid)
    setError('')
    try {
      const usage = await patchAccount(account.uid, { quotaMB: value })
      setItems((prev) => prev.map((item) => (item.uid === account.uid ? { ...item, quotaBytes: usage.quotaBytes } : item)))
      setDrafts((prev) => {
        const next = { ...prev }
        delete next[account.uid]
        return next
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving('')
    }
  }

  const toggleRole = async (account: AdminAccount) => {
    const next = account.role === 'admin' ? 'member' : 'admin'
    setSaving(account.uid)
    setError('')
    try {
      await patchAccount(account.uid, { role: next })
      setItems((prev) => prev.map((item) => (item.uid === account.uid ? { ...item, role: next } : item)))
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败')
    } finally {
      setSaving('')
    }
  }

  if (me?.role !== 'admin') {
    return (
      <section className="page">
        <h1 className="page__title">管理后台</h1>
        <p className="notice notice--warn">当前账号没有管理员权限。请联系站点管理员把邮箱加入 ADMIN_EMAILS 后重新登录。</p>
      </section>
    )
  }

  return (
    <section className="page page--wide">
      <h1 className="page__title">管理后台</h1>
      <p className="page__subtitle">
        共 {total} 个账号。配额调整后立即生效，用户下次上传即按新上限判断。
      </p>

      <div className="home-toolbar">
        <input
          className="search-input home-search"
          type="search"
          value={keyword}
          placeholder="按邮箱搜索"
          aria-label="搜索账号"
          onChange={(event) => setKeyword(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void load(keyword.trim())
          }}
        />
        <div className="home-filters">
          <button type="button" className="home-filter is-active" onClick={() => void load(keyword.trim())}>
            搜索
          </button>
        </div>
      </div>

      {error && <p className="notice notice--warn">{error}</p>}

      {loading ? (
        <p className="empty-state">加载中…</p>
      ) : items.length === 0 ? (
        <p className="empty-state">没有匹配的账号</p>
      ) : (
        <div className="file-table admin-table">
          <div className="file-table__head admin-table__head">
            <span>账号</span>
            <span>已用 / 配额</span>
            <span>内容</span>
            <span>配额 (MB)</span>
            <span>操作</span>
          </div>
          {items.map((account) => {
            const level = levelOf(account.usedBytes, account.quotaBytes)
            const draft = drafts[account.uid]
            const quotaMB = Math.round(account.quotaBytes / (1 << 20))
            const dirty = draft != null && draft !== quotaMB
            return (
              <div key={account.uid} className="file-table__row admin-table__row">
                <span className="file-table__title" title={account.uid}>
                  {account.email}
                  {account.role === 'admin' && <em className="admin-role">管理员</em>}
                </span>

                <span className="admin-usage">
                  <span className="quota-bar" data-level={level}>
                    <span style={{ width: `${Math.min(100, Math.round((account.usedBytes / Math.max(1, account.quotaBytes)) * 100))}%` }} />
                  </span>
                  <span className="admin-usage__text">
                    {formatBytes(account.usedBytes)} / {formatBytes(account.quotaBytes)}
                  </span>
                </span>

                <span className="file-table__meta">
                  文档 {account.documentCount} · 图片 {account.imageCount} · 版本 {account.versionCount} · 电子书 {account.ebookCount ?? 0}
                </span>

                <span className="admin-quota">
                  <input
                    className="dialog__input admin-quota__input"
                    type="number"
                    min={1}
                    max={10240}
                    value={draft ?? quotaMB}
                    onChange={(event) =>
                      setDrafts((prev) => ({ ...prev, [account.uid]: Number(event.target.value) || 0 }))
                    }
                  />
                  <button
                    type="button"
                    className="primary-button admin-quota__save"
                    disabled={!dirty || saving === account.uid}
                    onClick={() => void save(account)}
                  >
                    保存
                  </button>
                </span>

                <span className="file-table__actions">
                  <button
                    type="button"
                    className="link-button"
                    disabled={saving === account.uid || account.uid === me.uid}
                    onClick={() => void toggleRole(account)}
                  >
                    {account.role === 'admin' ? '取消管理员' : '设为管理员'}
                  </button>
                </span>
              </div>
            )
          })}
        </div>
      )}

      <section className="admin-block">
        <div className="admin-block__head">
          <h2 className="admin-block__title">登录白名单</h2>
          <span className="admin-block__badge" data-state={allow?.enforced ? 'on' : 'off'}>
            {allow?.enforced ? '已启用' : '未启用'}
          </span>
        </div>
        <p className="admin-block__hint">
          {allow?.enforced
            ? '只有名单内的邮箱或域名能注册和登录。域名条目放行该域下所有地址，例如 example.com 覆盖 a@example.com。'
            : '两份名单都为空时任何人都能注册。加入第一条后立即只放行名单内地址。'}
        </p>

        <div className="allow-add">
          <input
            className="search-input"
            value={allowValue}
            placeholder="name@example.com 或 example.com"
            aria-label="要加入白名单的邮箱或域名"
            onChange={(event) => setAllowValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void submitAllow()
            }}
          />
          <button
            type="button"
            className="primary-button"
            disabled={allowBusy || !allowValue.trim()}
            onClick={() => void submitAllow()}
          >
            添加
          </button>
        </div>

        {allowError && <p className="notice notice--warn">{allowError}</p>}

        <div className="allow-list">
          {(allow?.envItems ?? []).map((email) => (
            <div key={`env-${email}`} className="allow-row">
              <span className="allow-row__value">{email}</span>
              <span className="allow-tag" data-kind="email">
                邮箱
              </span>
              <span className="allow-row__note">环境变量 AUTH_ALLOWED_EMAILS，只读</span>
            </div>
          ))}
          {(allow?.items ?? []).map((item) => (
            <div key={item.id} className="allow-row">
              <span className="allow-row__value">
                {item.kind === 'domain' ? `@${item.pattern}` : item.pattern}
              </span>
              <span className="allow-tag" data-kind={item.kind}>
                {item.kind === 'domain' ? '域名' : '邮箱'}
              </span>
              <span className="allow-row__note">{item.createdAt}</span>
              <button
                type="button"
                className="link-button"
                disabled={allowBusy}
                onClick={() => void removeAllow(item.id)}
              >
                移除
              </button>
            </div>
          ))}
          {allow && allow.items.length === 0 && allow.envItems.length === 0 && (
            <p className="empty-state">还没有任何条目</p>
          )}
        </div>
      </section>
    </section>
  )
}
