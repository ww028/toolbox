import { useEffect, useRef } from 'react'
import { Compartment, EditorState } from '@codemirror/state'
import {
  EditorView,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  keymap,
  rectangularSelection,
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, undo } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import {
  bracketMatching,
  defaultHighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { oneDarkHighlightStyle } from '@codemirror/theme-one-dark'
import type { ThemeMode } from '@/lib/theme'

interface Props {
  value: string
  theme: ThemeMode
  onChange: (value: string) => void
  onSave: () => void
}

const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '14px',
    color: 'var(--color-text)',
    backgroundColor: 'transparent',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: "'SF Mono', ui-monospace, Menlo, Consolas, monospace",
    lineHeight: '1.75',
    overflow: 'auto',
  },
  '.cm-content': { padding: '14px 0', caretColor: 'var(--color-text)' },
  '.cm-line': { padding: '0 18px' },
  '.cm-activeLine': { backgroundColor: 'var(--color-accent-soft)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--color-accent-soft)',
  },
  '.cm-searchMatch': {
    backgroundColor: 'var(--color-accent-soft)',
    outline: '1px solid var(--color-accent)',
  },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--color-accent-soft)' },
  '.cm-panels': { backgroundColor: 'var(--color-bg-subtle)', color: 'var(--color-text)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--color-border)' },
  '.cm-textfield': {
    backgroundColor: 'var(--color-bg)',
    color: 'var(--color-text)',
    border: '1px solid var(--color-border)',
  },
  '.cm-button': {
    backgroundColor: 'var(--color-bg)',
    color: 'var(--color-text)',
    border: '1px solid var(--color-border)',
    backgroundImage: 'none',
  },
})

function wrapSelection(view: EditorView, before: string, after: string, placeholder = '') {
  const { from, to } = view.state.selection.main
  const text = view.state.sliceDoc(from, to) || placeholder
  view.dispatch({
    changes: { from, to, insert: before + text + after },
    selection: { anchor: from + before.length, head: from + before.length + text.length },
  })
  view.focus()
}

function prefixLines(view: EditorView, prefix: string) {
  const { from, to } = view.state.selection.main
  const first = view.state.doc.lineAt(from)
  const last = view.state.doc.lineAt(to)
  const changes = []
  for (let number = first.number; number <= last.number; number += 1) {
    changes.push({ from: view.state.doc.line(number).from, insert: prefix })
  }
  view.dispatch({ changes })
  view.focus()
}

function insertText(view: EditorView, text: string, cursorOffset = text.length) {
  const { from, to } = view.state.selection.main
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + cursorOffset },
  })
  view.focus()
}

function insertLink(view: EditorView) {
  const { from, to } = view.state.selection.main
  const text = view.state.sliceDoc(from, to) || '链接文字'
  insertText(view, `[${text}](https://)`, 1 + text.length + 3)
}

const ACTIONS: Array<{ label: string; title: string; run: (view: EditorView) => void }> = [
  { label: 'H2', title: '二级标题', run: (view) => prefixLines(view, '## ') },
  { label: 'B', title: '粗体', run: (view) => wrapSelection(view, '**', '**', '粗体') },
  { label: 'I', title: '斜体', run: (view) => wrapSelection(view, '*', '*', '斜体') },
  { label: 'S', title: '删除线', run: (view) => wrapSelection(view, '~~', '~~', '删除线') },
  { label: '引用', title: '引用', run: (view) => prefixLines(view, '> ') },
  { label: '•', title: '无序列表', run: (view) => prefixLines(view, '- ') },
  { label: '1.', title: '有序列表', run: (view) => prefixLines(view, '1. ') },
  { label: '</>', title: '行内代码', run: (view) => wrapSelection(view, '`', '`', '代码') },
  { label: '代码块', title: '代码块', run: (view) => insertText(view, '```\n\n```', 4) },
  { label: '链接', title: '链接', run: insertLink },
  { label: '表格', title: '插入表格', run: (view) => insertText(view, '| 列 1 | 列 2 |\n| --- | --- |\n| 内容 | 内容 |') },
]

export default function MarkdownEditor({ value, theme, onChange, onSave }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const onSaveRef = useRef(onSave)
  const highlightCompartment = useRef(new Compartment())

  onChangeRef.current = onChange
  onSaveRef.current = onSave

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          drawSelection(),
          dropCursor(),
          rectangularSelection(),
          crosshairCursor(),
          EditorView.lineWrapping,
          highlightActiveLine(),
          indentOnInput(),
          bracketMatching(),
          highlightSelectionMatches(),
          search({ top: true }),
          keymap.of([
            {
              key: 'Mod-s',
              run: () => {
                onSaveRef.current()
                return true
              },
            },
            ...defaultKeymap,
            ...historyKeymap,
            ...searchKeymap,
            indentWithTab,
          ]),
          markdown({ base: markdownLanguage }),
          editorTheme,
          highlightCompartment.current.of(
            syntaxHighlighting(theme === 'dark' ? oneDarkHighlightStyle : defaultHighlightStyle),
          ),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current(update.state.doc.toString())
          }),
          EditorView.contentAttributes.of({ 'aria-label': 'Markdown 正文', spellcheck: 'false' }),
        ],
      }),
    })
    viewRef.current = view
    view.focus()
    return () => {
      view.destroy()
      viewRef.current = null
    }
    // 编辑器只创建一次，外部内容变化由下方 effect 同步
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: highlightCompartment.current.reconfigure(
        syntaxHighlighting(theme === 'dark' ? oneDarkHighlightStyle : defaultHighlightStyle),
      ),
    })
  }, [theme])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (current === value) return
    view.dispatch({ changes: { from: 0, to: current.length, insert: value } })
  }, [value])

  return (
    <div className="md-editor">
      <div className="md-editor__toolbar" role="toolbar" aria-label="Markdown 格式">
        {ACTIONS.map((action) => (
          <button
            key={action.title}
            type="button"
            className="md-editor__button"
            title={action.title}
            aria-label={action.title}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              const view = viewRef.current
              if (view) action.run(view)
            }}
          >
            {action.label}
          </button>
        ))}
        <button
          type="button"
          className="md-editor__button"
          title="撤销"
          aria-label="撤销"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            const view = viewRef.current
            if (view) undo(view)
          }}
        >
          撤销
        </button>
        <button
          type="button"
          className="md-editor__button"
          title="重做"
          aria-label="重做"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            const view = viewRef.current
            if (view) redo(view)
          }}
        >
          重做
        </button>
      </div>
      <div className="md-editor__surface" ref={hostRef} />
    </div>
  )
}
