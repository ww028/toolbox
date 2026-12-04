import { zipSync, type Zippable } from 'fflate'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkRehype from 'remark-rehype'
import rehypeStringify from 'rehype-stringify'

export interface EpubChapter {
  title: string
  html: string
}

export interface EpubInput {
  title: string
  author: string
  chapters: EpubChapter[]
}

const encoder = new TextEncoder()
const encode = (text: string) => encoder.encode(text)

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

const TXT_HEADING = /^(第[0-9零一二三四五六七八九十百千万两]+[章回节卷部篇].*|Chapter\s+\d+.*|CHAPTER\s+\d+.*)$/

function txtChapters(text: string): Array<{ title: string; body: string }> {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const raw: Array<{ title: string; lines: string[] }> = []
  let current: { title: string; lines: string[] } | null = null

  for (const line of lines) {
    const trimmed = line.trim()
    if (TXT_HEADING.test(trimmed)) {
      if (current && current.lines.join('').trim()) raw.push(current)
      current = { title: trimmed, lines: [] }
    } else {
      if (!current) current = { title: '正文', lines: [] }
      current.lines.push(line)
    }
  }
  if (current && current.lines.join('').trim()) raw.push(current)
  if (raw.length === 0) raw.push({ title: '正文', lines })

  return raw.map((chapter) => ({
    title: chapter.title,
    body: chapter.lines
      .map((line) => (line.trim() ? `<p>${escapeXml(line.trim())}</p>` : ''))
      .join(''),
  }))
}

async function markdownChapters(text: string): Promise<Array<{ title: string; body: string }>> {
  const parser = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype)
    .use(rehypeStringify)

  const matches = [...text.matchAll(/^(#{1,2})\s+(.+)$/gm)]
  const raw: Array<{ title: string; body: string }> = []

  if (matches.length === 0) {
    raw.push({ title: '正文', body: text })
  } else {
    const before = text.slice(0, matches[0].index)
    if (before.trim()) raw.push({ title: '前言', body: before })
    matches.forEach((match, index) => {
      const start = (match.index ?? 0) + match[0].length
      const end = index + 1 < matches.length ? matches[index + 1].index : text.length
      raw.push({
        title: match[2].trim(),
        body: text.slice(start, end),
      })
    })
  }

  const chapters: Array<{ title: string; body: string }> = []
  for (const chapter of raw) {
    const html = String(await parser.process(chapter.body))
    chapters.push({ title: chapter.title, body: html })
  }
  return chapters
}

export async function chaptersFromText(
  text: string,
  kind: 'txt' | 'md',
): Promise<EpubChapter[]> {
  const raw = kind === 'txt' ? txtChapters(text) : await markdownChapters(text)
  return raw.map((chapter) => ({
    title: chapter.title,
    html: chapter.body,
  }))
}

export function buildEpub({ title, author, chapters }: EpubInput): Uint8Array {
  const bookId = `urn:uuid:${typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Date.now()}`
  const modified = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
  const safeTitle = escapeXml(title || '未命名书籍')
  const safeAuthor = escapeXml(author)

  const chapterFiles = chapters.map((chapter, index) => ({
    ...chapter,
    id: `chapter-${String(index + 1).padStart(3, '0')}.xhtml`,
  }))

  const manifest = chapterFiles
    .map((chapter, index) => `    <item id="chap${index + 1}" href="${chapter.id}" media-type="application/xhtml+xml"/>`)
    .join('\n')
  const spine = chapterFiles.map((_, index) => `    <itemref idref="chap${index + 1}"/>`).join('\n')
  const navItems = chapterFiles
    .map((chapter) => `      <li><a href="${chapter.id}">${escapeXml(chapter.title)}</a></li>`)
    .join('\n')

  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="zh-CN">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">${bookId}</dc:identifier>
    <dc:title>${safeTitle}</dc:title>
    ${safeAuthor ? `<dc:creator>${safeAuthor}</dc:creator>` : ''}
    <dc:language>zh-CN</dc:language>
    <meta property="dcterms:modified">${modified}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="css" href="style.css" media-type="text/css"/>
${manifest}
  </manifest>
  <spine>
${spine}
  </spine>
</package>`

  const nav = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="zh-CN">
<head><meta charset="utf-8"/><title>目录</title></head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>目录</h1>
    <ol>
${navItems}
    </ol>
  </nav>
</body>
</html>`

  const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`

  const style = `body { font-family: serif; line-height: 1.75; margin: 1em; color: #1f2329; }
h1 { font-size: 1.4em; margin: 1em 0 .8em; }
p { margin: 0 0 .6em; text-indent: 2em; }
`

  const files: Zippable = {
    mimetype: [encode('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': encode(container),
    'OEBPS/content.opf': encode(opf),
    'OEBPS/nav.xhtml': encode(nav),
    'OEBPS/style.css': encode(style),
  }

  for (const chapter of chapterFiles) {
    files[`OEBPS/${chapter.id}`] = encode(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="zh-CN">
<head><meta charset="utf-8"/><title>${escapeXml(chapter.title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body><h1>${escapeXml(chapter.title)}</h1>${chapter.html}</body>
</html>`)
  }

  return zipSync(files, { level: 6 })
}
