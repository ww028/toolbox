import type { Book } from '../library'

export const MAX_TEXT_CHARS = 2000
export const MAX_CONTEXT_CHARS = 400
export const MIN_CONTEXT_CHARS = 80
/** 单个翻译单元上限；超长段落按句号等切成不超过这个长度的句组 */
export const MAX_UNIT_CHARS = 1200
/** 一次请求最多携带的单元正文总量 */
export const MAX_UNITS_CHARS = 3000

const OPF_NS = 'http://www.idpf.org/2007/ops'

const BLOCK_TAGS = new Set([
  'P', 'DIV', 'LI', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'PRE', 'DD', 'DT', 'TD', 'TH', 'FIGCAPTION', 'SECTION', 'ARTICLE', 'ASIDE',
  'HEADER', 'FOOTER', 'TR', 'TABLE', 'UL', 'OL', 'DL', 'HR',
])

const EXCLUDE_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'NAV', 'TEMPLATE', 'SVG', 'CANVAS'])

export interface PageLocation {
  start: { cfi: string; href?: string; index: number; displayed?: { page: number; total: number } }
  end: { cfi: string; href?: string; displayed?: { page: number; total: number } }
  atStart?: boolean
  atEnd?: boolean
}

export interface PageUnit {
  /** 章节内稳定标识：块 CFI，或块 CFI + 句组起始偏移 */
  index: string
  chapterHref: string
  text: string
  startsBeforePage: boolean
  endsAfterPage: boolean
}

export interface PagePayload {
  bookTitle: string
  chapterHref: string
  chapterIndex: number
  startCfi: string
  endCfi: string
  /** 可见页文字，用于离屏校验与无单元时的回退展示 */
  text: string
  before: string
  after: string
  truncated: boolean
  /** 与当前页相交的完整段落/句组，按文档顺序 */
  units: PageUnit[]
  /** 当前页是否已到全书末尾 */
  atEnd?: boolean
}

export type ExtractFailure = 'empty' | 'unlocated' | 'unsupported'
export type ExtractResult = { ok: true; payload: PagePayload } | { ok: false; reason: ExtractFailure }

interface Boundary { node: Node; offset: number }

export function stripFragment(href: string): string {
  return (href || '').split('#')[0]
}

export function normalizeText(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function countCodePoints(value: string): number {
  let count = 0
  for (const _ of value) count += 1
  return count
}

function headChars(value: string, limit: number): string {
  return Array.from(value).slice(0, limit).join('')
}

function tailChars(value: string, limit: number): string {
  return Array.from(value).slice(-limit).join('')
}

function isFootnote(el: Element): boolean {
  const type = el.getAttributeNS(OPF_NS, 'type') ?? el.getAttribute('epub:type') ?? ''
  if (/\b(footnote|endnote|rearnote|note)\b/i.test(type)) return true
  const className = typeof el.className === 'string' ? el.className : ''
  return /(^|\s)(footnotes?|endnotes?|note)(\s|$)/i.test(className)
}

function isExcluded(el: Element): boolean {
  if (EXCLUDE_TAGS.has(el.tagName)) return true
  if ((el as HTMLElement).hidden) return true
  if (el.getAttribute('aria-hidden') === 'true') return true
  return isFootnote(el)
}

function createTextWalker(root: Node): TreeWalker {
  const doc = root.ownerDocument as Document
  return doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node: Node) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        return isExcluded(node as Element) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
      }
      return NodeFilter.FILTER_ACCEPT
    },
  })
}

function closestBlock(node: Node): Element | null {
  const doc = node.ownerDocument
  let el: Element | null = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement
  while (el && el !== doc?.body) {
    if (BLOCK_TAGS.has(el.tagName)) return el
    el = el.parentElement
  }
  return doc?.body ?? null
}

class TextBuilder {
  private parts: string[] = []
  private lastBlock: Element | null | undefined

  append(value: string, block: Element | null) {
    if (!value) return
    if (this.parts.length && block !== this.lastBlock) this.parts.push('\n')
    this.parts.push(value)
    this.lastBlock = block
  }

  br() {
    this.parts.push('\n')
    this.lastBlock = undefined
  }

  toString() {
    return this.parts.join('')
  }
}

function sliceTextNode(node: Text, range: Range): string {
  let start = 0
  let end = node.data.length
  if (node === range.startContainer) start = range.startOffset
  if (node === range.endContainer) end = range.endOffset
  if (end <= start) return ''
  return node.data.slice(start, end)
}

/** 按文档顺序收集 Range 内文字；块级元素和 <br> 转成换行，排除脚注/导航/脚本 */
export function collectTextFromRange(range: Range): string {
  const doc = range.startContainer.ownerDocument
  if (!doc?.body) return ''
  const walker = createTextWalker(doc.body)
  const builder = new TextBuilder()
  let node: Node | null = walker.nextNode()
  while (node) {
    let intersects = false
    try {
      intersects = range.intersectsNode(node)
    } catch {
      intersects = false
    }
    if (intersects) {
      if (node.nodeType === Node.TEXT_NODE) {
        const value = sliceTextNode(node as Text, range)
        if (value) builder.append(value, closestBlock(node))
      } else if ((node as Element).tagName === 'BR') {
        builder.br()
      }
    }
    node = walker.nextNode()
  }
  return builder.toString()
}

function collectBefore(doc: Document, boundary: Boundary, limit: number): string {
  if (!doc.body) return ''
  const point = doc.createRange()
  point.setStart(boundary.node, boundary.offset)
  point.collapse(true)
  const walker = createTextWalker(doc.body)
  const builder = new TextBuilder()
  let node: Node | null = walker.nextNode()
  while (node) {
    if (node === boundary.node && node.nodeType === Node.TEXT_NODE) {
      const value = (node as Text).data.slice(0, boundary.offset)
      if (value) builder.append(value, closestBlock(node))
      break
    }
    let cmp = 0
    try {
      cmp = point.comparePoint(node, 0)
    } catch {
      cmp = 0
    }
    if (cmp >= 0) break
    if (node.nodeType === Node.TEXT_NODE) {
      builder.append((node as Text).data, closestBlock(node))
    } else if ((node as Element).tagName === 'BR') {
      builder.br()
    }
    node = walker.nextNode()
  }
  return tailChars(normalizeText(builder.toString()), limit)
}

function collectAfter(doc: Document, boundary: Boundary, limit: number): string {
  if (!doc.body) return ''
  const point = doc.createRange()
  point.setStart(boundary.node, boundary.offset)
  point.collapse(true)
  const walker = createTextWalker(doc.body)
  const builder = new TextBuilder()
  let node: Node | null = walker.nextNode()
  while (node) {
    let value = ''
    if (node === boundary.node && node.nodeType === Node.TEXT_NODE) {
      value = (node as Text).data.slice(boundary.offset)
    } else {
      let cmp = 0
      try {
        cmp = point.comparePoint(node, 0)
      } catch {
        cmp = 0
      }
      if (cmp <= 0) {
        node = walker.nextNode()
        continue
      }
      if (node.nodeType === Node.TEXT_NODE) value = (node as Text).data
    }
    if (value) builder.append(value, closestBlock(node))
    else if ((node as Element).tagName === 'BR') builder.br()
    if (countCodePoints(normalizeText(builder.toString())) >= limit) break
    node = walker.nextNode()
  }
  return headChars(normalizeText(builder.toString()), limit)
}

function findContentsForCfi(rendition: any, cfi: string): any | null {
  const list = rendition?.getContents?.() ?? []
  for (const contents of list) {
    try {
      if (contents.range(cfi)) return contents
    } catch {
      /* 该 CFI 不属于这个文档 */
    }
  }
  return null
}

function safeRange(contents: any, cfi: string): Range | null {
  try {
    return contents.range(cfi) as Range
  } catch {
    return null
  }
}

function rangeToPage(range: Range): Range {
  const doc = range.startContainer.ownerDocument as Document
  const page = doc.createRange()
  page.setStart(range.startContainer, range.startOffset)
  page.setEnd(range.endContainer, range.endOffset)
  return page
}

function rangeInContents(contents: any, from: Range, to: Range): Range {
  const doc = contents.document as Document
  const range = doc.createRange()
  range.setStart(from.startContainer, from.startOffset)
  range.setEnd(to.endContainer, to.endOffset)
  return range
}

function rangeFromStartToEndOfBody(contents: any, start: Range): Range {
  const doc = contents.document as Document
  const body = doc.body
  const range = doc.createRange()
  range.setStart(start.startContainer, start.startOffset)
  range.setEnd(body, body.childNodes.length)
  return range
}

function rangeFromStartOfBodyToEnd(contents: any, end: Range): Range {
  const doc = contents.document as Document
  const body = doc.body
  const range = doc.createRange()
  range.setStart(body, 0)
  range.setEnd(end.endContainer, end.endOffset)
  return range
}

function bodyText(body: Element): string {
  const doc = body.ownerDocument as Document
  if (!doc) return ''
  const range = doc.createRange()
  range.selectNodeContents(body)
  return normalizeText(collectTextFromRange(range))
}

async function neighborText(
  book: any,
  index: number,
  side: 'before' | 'after',
  currentIndex: number,
  protectedIndexes?: Set<number>,
): Promise<string> {
  const section = book?.spine?.get?.(index)
  if (!section) return ''
  try {
    const root = await section.load(book.load.bind(book))
    const body = (root as Element)?.tagName?.toLowerCase() === 'body'
      ? root as Element
      : (root as Element)?.querySelector?.('body')
    if (!body) return ''
    const text = bodyText(body)
    return side === 'before' ? tailChars(text, MAX_CONTEXT_CHARS) : headChars(text, MAX_CONTEXT_CHARS)
  } catch {
    return ''
  } finally {
    if (index !== currentIndex && !protectedIndexes?.has(index)) {
      try { section.unload?.() } catch { /* 已卸载 */ }
    }
  }
}

interface TextSpan { start: number; end: number; text: string }

const SENTENCE_MARKS = new Set(['。', '！', '？', '；', '!', '?', ';'])
const SENTENCE_CLOSING = new Set(['”', '’', '」', '』', '）', ')', '》', '】'])

/** 英文句号只在后面是空白或结束时算句末，避开小数、缩写内部和网址里的点 */
function isSentenceEnd(text: string, index: number): boolean {
  const char = text[index]
  if (SENTENCE_MARKS.has(char)) return true
  return char === '.' && (index + 1 >= text.length || /\s/.test(text[index + 1]))
}

function splitUnitSentences(text: string): TextSpan[] {
  const spans: TextSpan[] = []
  let start = 0
  const push = (end: number) => {
    const value = text.slice(start, end)
    if (/[\p{L}\p{N}]/u.test(value)) spans.push({ start, end, text: value })
    start = end
  }
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (char === '\n') { push(i + 1); continue }
    if (!isSentenceEnd(text, i)) continue
    let end = i + 1
    while (end < text.length && SENTENCE_CLOSING.has(text[end])) end += 1
    push(end)
    i = end - 1
  }
  if (start < text.length) push(text.length)
  return spans
}

function groupSentences(sentences: TextSpan[], max: number): TextSpan[] {
  const groups: TextSpan[] = []
  let current: TextSpan | null = null
  for (const sentence of sentences) {
    if (sentence.text.length > max) {
      if (current) { groups.push(current); current = null }
      for (let offset = 0; offset < sentence.text.length; offset += max) {
        groups.push({
          start: sentence.start + offset,
          end: Math.min(sentence.end, sentence.start + offset + max),
          text: sentence.text.slice(offset, offset + max),
        })
      }
      continue
    }
    if (!current) {
      current = { ...sentence }
    } else if (sentence.end - current.start <= max) {
      current.end = sentence.end
      current.text += sentence.text
    } else {
      groups.push(current)
      current = { ...sentence }
    }
  }
  if (current) groups.push(current)
  return groups
}

function blockTextOf(doc: Document, block: Element): string {
  const range = doc.createRange()
  range.selectNodeContents(block)
  return normalizeText(collectTextFromRange(range))
}

function textBeforeInBlock(doc: Document, block: Element, node: Node, offset: number): string {
  const range = doc.createRange()
  range.setStart(block, 0)
  range.setEnd(node, offset)
  return normalizeText(collectTextFromRange(range))
}

/** 页面范围落在某个块内的可见部分；用它在块正文里定位，避免 CFI 在超长段落内不精确 */
function blockVisibleText(doc: Document, block: Element, pageRange: Range): string {
  const start = pageRange.startContainer
  const end = pageRange.endContainer
  const range = doc.createRange()
  if (block.contains(start)) range.setStart(start, pageRange.startOffset)
  else range.setStart(block, 0)
  if (block.contains(end)) range.setEnd(end, pageRange.endOffset)
  else range.setEnd(block, block.childNodes.length)
  return normalizeText(collectTextFromRange(range))
}

const blockOrdinals = new WeakMap<Document, Map<Element, number>>()

function blockOrdinal(doc: Document, block: Element): number {
  let map = blockOrdinals.get(doc)
  if (!map) {
    map = new Map()
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT, {
      acceptNode(node: Node) {
        const el = node as Element
        if (isExcluded(el)) return NodeFilter.FILTER_REJECT
        return BLOCK_TAGS.has(el.tagName) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
      },
    })
    let index = 0
    let node: Node | null = walker.nextNode()
    while (node) {
      map.set(node as Element, index)
      index += 1
      node = walker.nextNode()
    }
    blockOrdinals.set(doc, map)
  }
  return map.get(block) ?? -1
}

/** 块元素在章节内的稳定标识；优先用 CFI，失败时退回块序号 */
function blockKeyOf(contents: any, block: Element): string {
  try {
    const cfi = contents.cfiFromNode?.(block)
    if (cfi) return String(cfi)
  } catch { /* 退回块序号 */ }
  const doc = block.ownerDocument as Document
  return `${block.tagName}:${blockOrdinal(doc, block)}`
}

function collectBlocksInRange(range: Range): Element[] {
  const doc = range.startContainer.ownerDocument as Document
  if (!doc?.body) return []
  const seen = new Map<Element, true>()
  const add = (node: Node) => {
    const block = closestBlock(node)
    if (block && !seen.has(block)) seen.set(block, true)
  }
  add(range.startContainer)
  add(range.endContainer)
  const walker = createTextWalker(doc.body)
  let node: Node | null = walker.nextNode()
  while (node) {
    try {
      if (range.intersectsNode(node)) {
        if (node.nodeType === Node.TEXT_NODE) add(node)
        else if ((node as Element).tagName === 'BR') add(node)
      }
    } catch { /* 忽略无法比较的节点 */ }
    node = walker.nextNode()
  }
  const blocks = [...seen.keys()]
  const filtered = blocks.length > 1 ? blocks.filter(block => block !== doc.body) : blocks
  filtered.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1)
  return filtered
}

/** 收集与页面范围相交的完整段落/句组；单元基于章节正文，不随排版变化 */
function collectUnitsForRange(contents: any, range: Range, chapterHref: string): PageUnit[] {
  const doc = contents.document as Document
  const blocks = collectBlocksInRange(range)
  const startBlock = closestBlock(range.startContainer)
  const endBlock = closestBlock(range.endContainer)
  const units: PageUnit[] = []
  for (const block of blocks) {
    const text = blockTextOf(doc, block)
    if (!text) continue
    const isStart = block === startBlock
    const isEnd = block === endBlock
    let startOffset = 0
    let endOffset = text.length
    if (isStart) {
      try { startOffset = textBeforeInBlock(doc, block, range.startContainer, range.startOffset).length } catch { startOffset = 0 }
    }
    if (isEnd) {
      try { endOffset = textBeforeInBlock(doc, block, range.endContainer, range.endOffset).length } catch { endOffset = text.length }
    }
    // 超长段落内 CFI 可能不精确；用页面在该块内的可见文字反查偏移
    try {
      const visible = blockVisibleText(doc, block, range)
      if (visible) {
        const at = text.indexOf(visible)
        if (at >= 0) {
          startOffset = at
          endOffset = at + visible.length
        }
      }
    } catch { /* 保留 CFI 估算 */ }
    startOffset = Math.max(0, Math.min(startOffset, text.length))
    endOffset = Math.max(0, Math.min(endOffset, text.length))
    if (endOffset <= startOffset) continue

    const key = blockKeyOf(contents, block)
    if (text.length <= MAX_UNIT_CHARS) {
      units.push({
        index: key,
        chapterHref,
        text,
        startsBeforePage: startOffset > 0,
        endsAfterPage: endOffset < text.length,
      })
      continue
    }

    const groups = groupSentences(splitUnitSentences(text), MAX_UNIT_CHARS)
    let selected = groups.filter(group => group.end > startOffset && group.start < endOffset)
    if (!selected.length) {
      const at = groups.findIndex(group => group.start <= startOffset && group.end > startOffset)
      selected = at >= 0 ? [groups[at]] : groups.slice(-1)
    }
    selected.forEach((group, index) => {
      units.push({
        index: `${key}#${group.start}`,
        chapterHref,
        text: group.text,
        startsBeforePage: index === 0 && startOffset > group.start,
        endsAfterPage: index === selected.length - 1 && endOffset < group.end,
      })
    })
  }
  return units
}

export function isLayoutSupported(book: any, rendition: any, location?: PageLocation): boolean {
  if (book?.package?.metadata?.layout === 'pre-paginated') return false
  const index = location?.start.index
  if (typeof index === 'number') {
    const section = book?.spine?.get?.(index)
    const props = section?.properties
    const list = Array.isArray(props) ? props : typeof props === 'string' ? props.split(/\s+/) : []
    if (list.some((value: string) => value.includes('pre-paginated'))) return false
  }
  const contentsList: any[] = rendition?.getContents?.() ?? []
  for (const contents of contentsList) {
    try {
      const doc = contents.document as Document
      const style = doc?.defaultView?.getComputedStyle(doc.body)
      const writingMode = style?.writingMode || (style as any)?.webkitWritingMode || ''
      if (writingMode.startsWith('vertical')) return false
    } catch {
      /* 忽略无法读取的文档 */
    }
  }
  return true
}

export interface ExtractOptions {
  /** 正在显示的章节，不主动 unload */
  currentIndex?: number
  /** 离屏预译正在使用的章节 */
  protectedIndexes?: Set<number>
}

/**
 * 提取一个逻辑书页的可见文字与前后语境。
 * text 只来自可见 CFI Range，不因句子未完而扩段；前后文各自最多 400 字。
 */
export async function extractPage(
  book: Book | any,
  rendition: any,
  location: PageLocation,
  bookTitle: string,
  options: ExtractOptions = {},
): Promise<ExtractResult> {
  if (!location?.start?.cfi || !location?.end?.cfi) return { ok: false, reason: 'unlocated' }
  if (!isLayoutSupported(book, rendition, location)) return { ok: false, reason: 'unsupported' }

  const startContents = findContentsForCfi(rendition, location.start.cfi)
  const endContents = findContentsForCfi(rendition, location.end.cfi)
  if (!startContents || !endContents) return { ok: false, reason: 'unlocated' }

  const startRange = safeRange(startContents, location.start.cfi)
  const endRange = safeRange(endContents, location.end.cfi)
  if (!startRange || !endRange) return { ok: false, reason: 'unlocated' }

  const chapterIndex = location.start.index
  const chapterHref = stripFragment(location.start.href ?? '')
  const endChapterHref = stripFragment(location.end.href ?? chapterHref)
  let text = ''
  let before = ''
  let after = ''
  let units: PageUnit[] = []

  if (startContents === endContents) {
    const pageRange = rangeInContents(startContents, startRange, endRange)
    text = collectTextFromRange(pageRange)
    before = collectBefore(startContents.document, { node: pageRange.startContainer, offset: pageRange.startOffset }, MAX_CONTEXT_CHARS)
    after = collectAfter(startContents.document, { node: pageRange.endContainer, offset: pageRange.endOffset }, MAX_CONTEXT_CHARS)
    units = collectUnitsForRange(startContents, pageRange, chapterHref)
  } else {
    // 跨章节书页：分别取首章尾段与末章首段，不跨 Document 设置 Range 端点
    const startPageRange = rangeFromStartToEndOfBody(startContents, startRange)
    const endPageRange = rangeFromStartOfBodyToEnd(endContents, endRange)
    text = [
      collectTextFromRange(startPageRange),
      collectTextFromRange(endPageRange),
    ].filter(Boolean).join('\n')
    before = collectBefore(startContents.document, { node: startRange.startContainer, offset: startRange.startOffset }, MAX_CONTEXT_CHARS)
    after = collectAfter(endContents.document, { node: endRange.endContainer, offset: endRange.endOffset }, MAX_CONTEXT_CHARS)
    units = [
      ...collectUnitsForRange(startContents, startPageRange, chapterHref),
      ...collectUnitsForRange(endContents, endPageRange, endChapterHref),
    ]
  }

  text = normalizeText(text)
  before = normalizeText(before)
  after = normalizeText(after)
  if (!/[\p{L}\p{N}]/u.test(text)) return { ok: false, reason: 'empty' }

  let textTruncated = false
  if (countCodePoints(text) > MAX_TEXT_CHARS) {
    text = headChars(text, MAX_TEXT_CHARS)
    textTruncated = true
  }

  let unitTruncated = false
  let totalUnitChars = 0
  const cappedUnits: PageUnit[] = []
  for (const unit of units) {
    if (totalUnitChars + unit.text.length > MAX_UNITS_CHARS) { unitTruncated = true; break }
    totalUnitChars += unit.text.length
    cappedUnits.push(unit)
  }
  units = cappedUnits
  let truncated = unitTruncated
  if (!units.length) {
    // 极端结构下没有可识别的块：退回整页文字作为一个单元
    units = [{
      index: 'range',
      chapterHref,
      text,
      startsBeforePage: false,
      endsAfterPage: false,
    }]
    truncated = textTruncated
  }

  const currentIndex = options.currentIndex ?? chapterIndex
  if (countCodePoints(before) < MIN_CONTEXT_CHARS) {
    const extra = await neighborText(book, chapterIndex - 1, 'before', currentIndex, options.protectedIndexes)
    if (extra) before = tailChars(normalizeText(`${extra}\n${before}`), MAX_CONTEXT_CHARS)
  }
  if (countCodePoints(after) < MIN_CONTEXT_CHARS) {
    const extra = await neighborText(book, chapterIndex + 1, 'after', currentIndex, options.protectedIndexes)
    if (extra) after = headChars(normalizeText(`${after}\n${extra}`), MAX_CONTEXT_CHARS)
  }

  return {
    ok: true,
    payload: {
      bookTitle,
      chapterHref,
      chapterIndex,
      startCfi: location.start.cfi,
      endCfi: location.end.cfi,
      text,
      before: headChars(before, MAX_CONTEXT_CHARS),
      after: headChars(after, MAX_CONTEXT_CHARS),
      truncated,
      units,
      atEnd: Boolean(location.atEnd),
    },
  }
}

/** 从离屏 rendition 提取一页文字；失败返回 null，不阻塞当前页 */
export async function extractFromRendition(
  book: Book | any,
  rendition: any,
  location: PageLocation,
  bookTitle: string,
  currentIndex: number,
): Promise<PagePayload | null> {
  try {
    const result = await extractPage(book, rendition, location, bookTitle, { currentIndex })
    return result.ok ? result.payload : null
  } catch {
    return null
  }
}

export { rangeToPage, findContentsForCfi }
