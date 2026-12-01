import type { HighlighterCore } from 'shiki/core'
import { useEffect, useMemo, useState } from 'react'

/**
 * 高亮器按需加载：
 * - shiki 内核、主题、语言包全部走动态 import，不进首屏包
 * - 某语言第一次出现时才拉对应语法包（每个语言一个独立 chunk）
 * - 结果按「语言 + 内容」缓存，回看同一段代码不重复计算
 */
const cache = new Map<string, string>()

const LANG_ALIASES: Record<string, string> = {
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  bash: 'bash',
  js: 'javascript',
  ts: 'typescript',
  py: 'python',
  yml: 'yaml',
  md: 'markdown',
  '': 'text',
}

type LangLoader = () => Promise<{ default: unknown }>

const LANG_LOADERS: Record<string, LangLoader> = {
  bash: () => import('shiki/langs/bash.mjs'),
  shellscript: () => import('shiki/langs/shellscript.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  diff: () => import('shiki/langs/diff.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  c: () => import('shiki/langs/c.mjs'),
  cpp: () => import('shiki/langs/cpp.mjs'),
  csharp: () => import('shiki/langs/csharp.mjs'),
  kotlin: () => import('shiki/langs/kotlin.mjs'),
  swift: () => import('shiki/langs/swift.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
  xml: () => import('shiki/langs/xml.mjs'),
}

let corePromise: Promise<HighlighterCore> | null = null
const loadedLangs = new Set<string>()

function getCore(): Promise<HighlighterCore> {
  if (!corePromise) {
    corePromise = (async () => {
      const [{ createHighlighterCore }, { createJavaScriptRegexEngine }, light, dark] =
        await Promise.all([
          import('shiki/core'),
          import('shiki/engine/javascript'),
          import('shiki/themes/github-light.mjs'),
          import('shiki/themes/github-dark.mjs'),
        ])

      return createHighlighterCore({
        themes: [light.default, dark.default],
        langs: [],
        engine: createJavaScriptRegexEngine(),
      })
    })()
  }
  return corePromise
}

async function highlight(code: string, lang: string): Promise<string> {
  const normalized = LANG_ALIASES[lang] ?? lang
  const key = `${normalized}\u0000${code}`
  const hit = cache.get(key)
  if (hit) return hit

  const loader: LangLoader | undefined = LANG_LOADERS[normalized]
  if (!loader && normalized !== 'text') {
    // 不在支持范围的语言直接按纯文本展示，避免拉整个语言库
    return escapeHtml(code)
  }

  try {
    const core = await getCore()
    if (loader !== undefined && !loadedLangs.has(normalized)) {
      await core.loadLanguage(loader() as never)
      loadedLangs.add(normalized)
    }

    const html = core.codeToHtml(code, {
      lang: loader !== undefined ? normalized : 'text',
      themes: { light: 'github-light', dark: 'github-dark' },
    })
    cache.set(key, html)
    return html
  } catch {
    return escapeHtml(code)
  }
}

function escapeHtml(code: string): string {
  return `<pre class="shiki"><code>${code
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')}</code></pre>`
}

interface Props {
  code: string
  lang: string
}

const COLLAPSE_THRESHOLD = 24

export function CodeBlock({ code, lang }: Props) {
  const [html, setHtml] = useState(() => cache.get(`${LANG_ALIASES[lang] ?? lang}\u0000${code}`) ?? '')
  const [copied, setCopied] = useState(false)
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    let alive = true
    void highlight(code, lang).then((result) => {
      if (alive) setHtml(result)
    })
    return () => {
      alive = false
    }
  }, [code, lang])

  const lineCount = useMemo(() => code.split('\n').length, [code])
  const collapsible = lineCount > COLLAPSE_THRESHOLD
  const collapsed = collapsible && !expanded

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="code-block">
      <div className="code-block__bar">
        <span className="code-block__lang">{lang || 'text'}</span>
        <button type="button" className="code-block__action" onClick={handleCopy}>
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <div
        className={`code-block__body${collapsed ? ' is-collapsed' : ''}`}
        // shiki 输出的 HTML 已转义代码内容，这里不存在注入风险
        dangerouslySetInnerHTML={{ __html: html || escapeHtml(code) }}
      />
      {collapsible && (
        <button type="button" className="code-block__expand" onClick={() => setExpanded((v) => !v)}>
          {expanded ? '收起' : `展开全部 ${lineCount} 行`}
        </button>
      )}
    </div>
  )
}
