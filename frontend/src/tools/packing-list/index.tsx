import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ApiError } from '@/lib/api/client'
import { downloadBlob } from '@/lib/download'
import ChecklistCard from './components/ChecklistCard'
import ChecklistDialog from './components/ChecklistDialog'
import ConfirmDialog from './components/ConfirmDialog'
import AiOrganizeDialog from './components/AiOrganizeDialog'
import { checklistCapabilities, checklistRepository } from './repository'
import type { Checklist } from './types'
import './style.css'

export default function PackingListPage() {
  const navigate = useNavigate()
  const [items, setItems] = useState<Checklist[] | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  const [importFile, setImportFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    setError('')
    try {
      setItems(await checklistRepository.list())
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '加载清单失败，请稍后重试')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const openCreate = () => {
    setCreateOpen(true)
  }

  const handleExport = async () => {
    try {
      const blob = await checklistRepository.exportAll?.()
      if (!blob) return
      const date = new Date().toISOString().slice(0, 10)
      downloadBlob(blob, `packing-lists-${date}.json`)
      setNotice('已导出清单与历史记录')
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : '导出失败')
    }
  }

  const handleImport = async () => {
    if (!importFile || busy) return
    setBusy(true)
    setNotice('')
    try {
      const result = await checklistRepository.importAll?.(importFile)
      setImportFile(null)
      setNotice(result ? `已导入 ${result.imported} 个清单` : '导入完成')
      await load()
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : '导入失败，请确认是出行清单导出的备份')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="page page--wide pl-page">
      <header className="page-header pl-page__header">
        <div>
          <h1 className="page__title">出行清单</h1>
          <p className="page__subtitle">
            按场景维护可复用的物品清单，出行前逐项勾选，完成时保留未带记录。
          </p>
        </div>
        <div className="pl-page__actions">
          {checklistCapabilities.canExport && (
            <button type="button" className="ghost-button" onClick={() => void handleExport()}>
              导出 JSON
            </button>
          )}
          {checklistCapabilities.canImport && (
            <>
              <button type="button" className="ghost-button" onClick={() => fileInput.current?.click()}>
                导入 JSON
              </button>
              <input
                ref={fileInput}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file) setImportFile(file)
                }}
              />
            </>
          )}
          <button type="button" className="ghost-button" onClick={() => setAiOpen(true)}>
            AI 整理
          </button>
          <button type="button" className="primary-button" onClick={() => openCreate()}>
            新建清单
          </button>
        </div>
      </header>

      {notice && <p className="pl-notice">{notice}</p>}
      {error && (
        <div className="pl-notice is-error">
          {error}
          <button type="button" className="link-button" onClick={() => void load()}>
            重试
          </button>
        </div>
      )}

      {items === null && !error && <p className="pl-empty">正在加载清单…</p>}

      {items !== null && items.length === 0 && (
        <div className="pl-empty-panel">
          <h2>还没有出行清单</h2>
          <p>点击右上角「新建清单」，可以选择场景模板或从空白清单开始；也可以使用「AI 整理」粘贴文本自动生成。</p>
        </div>
      )}

      {items !== null && items.length > 0 && (
        <div className="pl-grid">
          {items.map((item) => <ChecklistCard key={item.id} checklist={item} />)}
        </div>
      )}

      <ChecklistDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(created) => {
          setCreateOpen(false)
          navigate(`/tools/packing-list/${created.id}`, { state: { startInEdit: true } })
        }}
      />

      <AiOrganizeDialog
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        onCreated={(created) => {
          setAiOpen(false)
          navigate(`/tools/packing-list/${created.id}`, { state: { startInEdit: true } })
        }}
      />

      {importFile && (
        <ConfirmDialog
          title="导入清单备份"
          message="导入会覆盖当前浏览器里的全部清单与历史记录，且无法撤销。"
          confirmLabel="覆盖导入"
          danger
          busy={busy}
          onCancel={() => setImportFile(null)}
          onConfirm={() => void handleImport()}
        />
      )}
    </section>
  )
}
