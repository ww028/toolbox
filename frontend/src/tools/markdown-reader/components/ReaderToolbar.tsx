import type { ThemeMode } from '@/lib/theme'

interface Props {
  fileName: string
  editing: boolean
  dirty: boolean
  saving: boolean
  onEdit: () => void
  onSave: () => void
  onCancel: () => void
  previewVisible: boolean
  onTogglePreview: () => void
  editMode: 'wysiwyg' | 'source'
  onEditModeChange: (mode: 'wysiwyg' | 'source') => void
  onDownload: () => void
  onCompare: () => void
  onExportHtml: () => void
  onPrint: () => void
  exporting: boolean
  theme: ThemeMode
  fontSize: number
  width: number
  onBack: () => void
  onToggleTheme: () => void
  onFontSizeChange: (next: number) => void
  onWidthChange: (next: number) => void
}

const FONT_MIN = 14
const FONT_MAX = 20
const WIDTH_MIN = 640
const WIDTH_MAX = 960

export function ReaderToolbar({
  fileName,
  editing,
  dirty,
  saving,
  onEdit,
  onSave,
  onCancel,
  previewVisible,
  onTogglePreview,
  editMode,
  onEditModeChange,
  onDownload,
  onCompare,
  onExportHtml,
  onPrint,
  exporting,
  theme,
  fontSize,
  width,
  onBack,
  onToggleTheme,
  onFontSizeChange,
  onWidthChange,
}: Props) {
  return (
    <div className="reader-toolbar">
      <div className="reader-toolbar__left">
        <button type="button" className="ghost-button" onClick={onBack}>
          ← 返回
        </button>
        <span className="reader-toolbar__filename" title={fileName}>
          {fileName}
        </span>
        {editing && <span className="reader-toolbar__dirty">{dirty ? '未保存' : '已保存'}</span>}
      </div>

      <div className="reader-toolbar__right">
        <div className="toolbar-group">
          <button
            type="button"
            className="toolbar-button"
            disabled={fontSize <= FONT_MIN}
            onClick={() => onFontSizeChange(Math.max(FONT_MIN, fontSize - 1))}
          >
            A-
          </button>
          <span className="toolbar-value">{fontSize}</span>
          <button
            type="button"
            className="toolbar-button"
            disabled={fontSize >= FONT_MAX}
            onClick={() => onFontSizeChange(Math.min(FONT_MAX, fontSize + 1))}
          >
            A+
          </button>
        </div>

        <div className="toolbar-group">
          <button
            type="button"
            className="toolbar-button"
            disabled={width <= WIDTH_MIN}
            onClick={() => onWidthChange(Math.max(WIDTH_MIN, width - 80))}
          >
            窄
          </button>
          <button
            type="button"
            className="toolbar-button"
            disabled={width >= WIDTH_MAX}
            onClick={() => onWidthChange(Math.min(WIDTH_MAX, width + 80))}
          >
            宽
          </button>
        </div>

        <div className="toolbar-group">
          <button type="button" className="toolbar-button" onClick={onCompare}>
            对比
          </button>
          <button
            type="button"
            className="toolbar-button"
            onClick={onExportHtml}
            disabled={exporting}
          >
            {exporting ? '导出中…' : '导出 HTML'}
          </button>
          <button type="button" className="toolbar-button" onClick={onPrint} disabled={exporting}>
            打印
          </button>
        </div>

        <button type="button" className="toolbar-button" onClick={onDownload}>
          下载
        </button>

        {editing ? (
          <div className="toolbar-group">
            <div className="toolbar-segment" role="group" aria-label="编辑模式">
              <button
                type="button"
                className={`toolbar-button${editMode === 'wysiwyg' ? ' is-active' : ''}`}
                aria-pressed={editMode === 'wysiwyg'}
                onClick={() => onEditModeChange('wysiwyg')}
              >
                所见即所得
              </button>
              <button
                type="button"
                className={`toolbar-button${editMode === 'source' ? ' is-active' : ''}`}
                aria-pressed={editMode === 'source'}
                onClick={() => onEditModeChange('source')}
              >
                源码
              </button>
            </div>
            <button type="button" className="toolbar-button" onClick={onTogglePreview}>
              {previewVisible ? '隐藏预览' : '显示预览'}
            </button>
            <button type="button" className="toolbar-button" onClick={onCancel} disabled={saving}>
              取消
            </button>
            <button type="button" className="primary-button primary-button--small" onClick={onSave} disabled={saving}>
              {saving ? '保存中…' : '保存'}
            </button>
          </div>
        ) : (
          <button type="button" className="toolbar-button" onClick={onEdit}>
            编辑
          </button>
        )}

        <button type="button" className="toolbar-button" onClick={onToggleTheme}>
          {theme === 'dark' ? '浅色' : '深色'}
        </button>
      </div>
    </div>
  )
}
