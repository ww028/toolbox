import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkRehype from 'remark-rehype'
import rehypeKatex from 'rehype-katex'
import rehypeSlug from 'rehype-slug'
import rehypeStringify from 'rehype-stringify'
import { downloadText, safeFilename } from '@/lib/download'
import { normalizeMarkdown } from '@/lib/md/normalize'
import tokensCss from '@/styles/tokens.css?raw'
import markdownCss from '@/styles/markdown.css?raw'
import katexCss from 'katex/dist/katex.min.css?raw'

const EXPORT_CSS = `
html, body { margin: 0; padding: 0; background: #f5f6f7; }
body {
  font-family: var(--font-sans);
  color: var(--color-text);
  -webkit-font-smoothing: antialiased;
}
.export-page { padding: 32px 20px 80px; }
.export-page .reader-article {
  max-width: 800px;
  padding: 48px 56px;
  border-radius: 8px;
  background: var(--color-bg);
  box-shadow: 0 4px 24px rgba(31, 35, 41, 0.08);
}
.export-page .reader-article__title { margin-top: 0; }
@media (max-width: 640px) {
  .export-page { padding: 0; }
  .export-page .reader-article { padding: 24px 18px; border-radius: 0; box-shadow: none; }
}
@media print {
  html, body { background: #fff; }
  .export-page { padding: 0; }
  .export-page .reader-article { max-width: none; padding: 0; border-radius: 0; box-shadow: none; }
  .markdown-body { font-size: 12pt; }
}
`

interface ExportOptions {
  content: string
  filename: string
  title: string
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function fileBaseName(filename: string): string {
  return filename.replace(/\.[^.]+$/, '') || 'document'
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('图片读取失败'))
    reader.readAsDataURL(blob)
  })
}

async function inlineImages(document: Document): Promise<void> {
  const images = Array.from(document.querySelectorAll('img'))
  let total = 0

  for (const image of images) {
    const src = image.getAttribute('src')
    if (!src || src.startsWith('data:')) continue
    if (total > 15 * 1024 * 1024) break
    try {
      const response = await fetch(src, { mode: 'cors' })
      if (!response.ok) continue
      const blob = await response.blob()
      if (!blob.type.startsWith('image/') || blob.size > 4 * 1024 * 1024) continue
      const dataUrl = await blobToDataUrl(blob)
      image.setAttribute('src', dataUrl)
      total += dataUrl.length
    } catch {
      // 跨域或离线时保留原地址，不阻断导出
    }
  }
}

export async function buildStandaloneHtml({
  content,
  filename,
  title,
}: ExportOptions): Promise<string> {
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkMath)
    .use(remarkRehype)
    .use(rehypeKatex)
    .use(rehypeSlug)
    .use(rehypeStringify)

  const source = normalizeMarkdown(content)
  const rawHtml = String(await processor.process(source))
  const parsed = new DOMParser().parseFromString(`<body>${rawHtml}</body>`, 'text/html')
  await inlineImages(parsed)

  const hideFirstH1 = /^#\s/.test(source.trimStart())
  const bodyClass = `markdown-body${hideFirstH1 ? ' is-title-inlined' : ''}`
  const exportedAt = new Date().toLocaleString('zh-CN', { hour12: false })

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
<style>
${katexCss}
${tokensCss}
${markdownCss}
${EXPORT_CSS}
</style>
</head>
<body>
<main class="export-page">
<article class="reader-article" style="--reader-font-size: 16px; --reader-width: 800px">
<h1 class="reader-article__title">${escapeHtml(title)}</h1>
<div class="reader-article__meta">${escapeHtml(filename)} · 导出于 ${escapeHtml(exportedAt)}</div>
<div class="${bodyClass}">
${parsed.body.innerHTML}
</div>
</article>
</main>
</body>
</html>`
}

export async function exportStandaloneHtml(options: ExportOptions): Promise<void> {
  const html = await buildStandaloneHtml(options)
  downloadText(html, `${safeFilename(fileBaseName(options.filename))}.html`, 'text/html;charset=utf-8')
}

export async function printStandaloneHtml(options: ExportOptions): Promise<void> {
  const html = await buildStandaloneHtml(options)
  const iframe = document.createElement('iframe')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;'
  iframe.srcdoc = html
  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus()
      iframe.contentWindow?.print()
    } finally {
      window.setTimeout(() => iframe.remove(), 1500)
    }
  }
  document.body.appendChild(iframe)
}
