import { useEffect, useRef, type MouseEvent as ReactMouseEvent } from 'react'
import { Editor, defaultValueCtx, editorViewCtx, editorViewOptionsCtx, rootCtx } from '@milkdown/core'
import { Milkdown, MilkdownProvider, useEditor } from '@milkdown/react'
import {
  commonmark,
  createCodeBlockCommand,
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleLinkCommand,
  toggleStrongCommand,
  turnIntoTextCommand,
  wrapInBlockquoteCommand,
  wrapInBulletListCommand,
  wrapInHeadingCommand,
  wrapInOrderedListCommand,
} from '@milkdown/preset-commonmark'
import { gfm, insertTableCommand, toggleStrikethroughCommand } from '@milkdown/preset-gfm'
import { history, redoCommand, undoCommand } from '@milkdown/plugin-history'
import { listener, listenerCtx } from '@milkdown/plugin-listener'
import { callCommand, replaceAll } from '@milkdown/utils'
import { normalizeMarkdown } from '@/lib/md/normalize'

interface Props {
  value: string
  onChange: (value: string) => void
  onSave: () => void
}

interface Action {
  label: string
  title: string
  run: (editor: Editor) => void
}

function WysiwygInner({ value, onChange, onSave }: Props) {
  const onChangeRef = useRef(onChange)
  const onSaveRef = useRef(onSave)
  const initialValue = useRef(value)
  const lastMarkdown = useRef(value)
  const suppressNext = useRef(false)

  onChangeRef.current = onChange
  onSaveRef.current = onSave

  const { get, loading } = useEditor((root) => {
    return Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, root)
        ctx.set(defaultValueCtx, normalizeMarkdown(initialValue.current))
        ctx.set(editorViewOptionsCtx, {
          attributes: {
            class: 'markdown-body md-wysiwyg__content',
            'aria-label': 'Markdown 正文',
          },
        })
        ctx.get(listenerCtx).markdownUpdated((_, markdown) => {
          lastMarkdown.current = markdown
          if (suppressNext.current) {
            suppressNext.current = false
            return
          }
          onChangeRef.current(markdown)
        })
      })
      .use(commonmark)
      .use(gfm)
      .use(history)
      .use(listener)
  })

  // 外部内容变化（冲突重载等）时替换文档；用户输入走 markdownUpdated，不会触发这里
  useEffect(() => {
    if (loading) return
    const editor = get()
    if (!editor || value === lastMarkdown.current) return
    suppressNext.current = true
    editor.action(replaceAll(normalizeMarkdown(value)))
  }, [value, loading, get])

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        onSaveRef.current()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  const action = (key: Parameters<typeof callCommand>[0], payload?: unknown) => {
    const editor = get()
    if (editor) editor.action(callCommand(key as never, payload as never))
  }

  const toggleTask = (event: ReactMouseEvent<HTMLDivElement>) => {
    const li = (event.target as HTMLElement).closest('li[data-item-type="task"]')
    if (!(li instanceof HTMLElement)) return
    // 只有点在左侧勾选框区域才切换，点正文继续正常编辑
    if (event.clientX - li.getBoundingClientRect().left > 26) return
    const editor = get()
    if (!editor) return
    editor.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      const $pos = view.state.doc.resolve(view.posAtDOM(li, 0))
      for (let depth = $pos.depth; depth > 0; depth -= 1) {
        const node = $pos.node(depth)
        if (node.type.name === 'list_item' && node.attrs.checked != null) {
          view.dispatch(
            view.state.tr.setNodeMarkup($pos.before(depth), undefined, {
              ...node.attrs,
              checked: !node.attrs.checked,
            }),
          )
          break
        }
      }
      view.focus()
    })
  }

  const actions: Action[] = [
    { label: '正文', title: '正文', run: () => action(turnIntoTextCommand.key) },
    { label: 'H2', title: '二级标题', run: () => action(wrapInHeadingCommand.key, 2) },
    { label: 'B', title: '粗体', run: () => action(toggleStrongCommand.key) },
    { label: 'I', title: '斜体', run: () => action(toggleEmphasisCommand.key) },
    { label: 'S', title: '删除线', run: () => action(toggleStrikethroughCommand.key) },
    { label: '引用', title: '引用', run: () => action(wrapInBlockquoteCommand.key) },
    { label: '•', title: '无序列表', run: () => action(wrapInBulletListCommand.key) },
    { label: '1.', title: '有序列表', run: () => action(wrapInOrderedListCommand.key) },
    { label: '</>', title: '行内代码', run: () => action(toggleInlineCodeCommand.key) },
    { label: '代码块', title: '代码块', run: () => action(createCodeBlockCommand.key) },
    {
      label: '链接',
      title: '链接',
      run: (editor) => {
        const href = window.prompt('链接地址（留空取消）', 'https://')
        if (href) editor.action(callCommand(toggleLinkCommand.key, { href }))
      },
    },
    { label: '表格', title: '插入表格', run: () => action(insertTableCommand.key, { row: 2, col: 2 }) },
    { label: '撤销', title: '撤销', run: () => action(undoCommand.key) },
    { label: '重做', title: '重做', run: () => action(redoCommand.key) },
  ]

  return (
    <div className="md-editor md-wysiwyg">
      <div className="md-editor__toolbar" role="toolbar" aria-label="Markdown 格式">
        {actions.map((item) => (
          <button
            key={item.title}
            type="button"
            className="md-editor__button"
            title={item.title}
            aria-label={item.title}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              const editor = get()
              if (editor) item.run(editor)
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="md-wysiwyg__surface" onClick={toggleTask}>
        <Milkdown />
        {loading && <div className="md-wysiwyg__loading">编辑器加载中…</div>}
      </div>
    </div>
  )
}

export default function WysiwygEditor(props: Props) {
  return (
    <MilkdownProvider>
      <WysiwygInner {...props} />
    </MilkdownProvider>
  )
}
