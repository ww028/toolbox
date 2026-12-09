import type { Book } from '../library'

export const MAX_TEXT_CHARS = 2000
/** 单个翻译单元上限；超长段落按句号等切成不超过这个长度的句组 */
export const MAX_UNIT_CHARS = 1200
/** 一次请求最多携带的单元正文总量；预留【句N】标记开销，服务端上限仍是 3000 */
export const MAX_UNITS_CHARS = 2800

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

export type SentenceOrigin = 'current' | 'prev' | 'next'

export interface PageSentence {
  text: string
  origin: SentenceOrigin
}

export interface PageUnit {
  /** 章节内稳定标识：块 CFI，或块 CFI + 句组起始偏移 */
  index: string
  chapterHref: string
  text: string
  /** 单元原文在页首之前还有内容（原文从上一页延续过来） */
  startsBeforePage: boolean
  /** 单元原文在页尾之后还有内容（原文延续到下一页） */
  endsAfterPage: boolean
  /** 单元内逐句原文及其来源页；用于逐句着色 */
  sentences: PageSentence[]
}

export interface PagePayload {
  bookTitle: string
  chapterHref: string
  chapterIndex: number
  startCfi: string
  endCfi: string
  /** 可见页文字，用于离屏校验与无单元时的回退展示 */
  text: string
  truncated: boolean
  /** 与当前页相交的完整段落/句组；跨页部分保留，供译文标注来源页 */
  units: PageUnit[]
  /** 当前页是否已到全书末尾 */
  atEnd?: boolean
}

export type ExtractFailure = 'empty' | 'unlocated' | 'unsupported'
export type ExtractResult = { ok: true; payload: PagePayload } | { ok: false; reason: ExtractFailure }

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

/**
 * 收集与页面范围相交的完整段落/句组；跨页段落保留完整正文，
 * 同时记录它在本页之前或之后还有内容，供译文块标注来源页。
 */
function collectUnitsForRange(contents: any, range: Range, chapterHref: string, viewerEl?: HTMLElement | null): PageUnit[] {
  const doc = contents.document as Document
  const blocks = collectBlocksInRange(range)
  const clip = viewportClip(contents, viewerEl)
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
    const origin = blockOriginFlags(block, clip)
    const startsBeforePage = origin ? origin.startsBeforePage : startOffset > 0
    const endsAfterPage = origin ? origin.endsAfterPage : endOffset < text.length
    const blockRange = visibleBlockRange(block, clip, text, { startsBeforePage, endsAfterPage })
    if (text.length <= MAX_UNIT_CHARS) {
      units.push({
        index: key,
        chapterHref,
        text,
        startsBeforePage,
        endsAfterPage,
        sentences: unitSentences(text, blockRange.start, blockRange.end),
      })
      continue
    }

    const groups = groupSentences(splitUnitSentences(text), MAX_UNIT_CHARS)
    let selected = groups.filter(group => group.end > startOffset && group.start < endOffset)
    if (!selected.length) {
      const at = groups.findIndex(group => group.start <= startOffset && group.end > startOffset)
      selected = at >= 0 ? [groups[at]] : groups.slice(-1)
    }
    const firstGroupIndex = groups.indexOf(selected[0])
    const lastGroupIndex = groups.indexOf(selected[selected.length - 1])
    selected.forEach((group, index) => {
      // 只有块首/块尾组的跨页才用视口几何；中间句组仍按页内偏移判断，避免组边界误标
      const groupStartsBefore = index === 0
        ? (origin && firstGroupIndex === 0 ? origin.startsBeforePage : startOffset > group.start)
        : false
      const groupEndsAfter = index === selected.length - 1
        ? (origin && lastGroupIndex === groups.length - 1 ? origin.endsAfterPage : endOffset < group.end)
        : false
      const groupDenseStart = denseText(text.slice(0, group.start)).length
      const groupDenseLength = denseText(group.text).length
      const localStart = Math.max(0, Math.min(groupDenseLength, blockRange.start - groupDenseStart))
      const localEnd = Math.max(localStart, Math.min(groupDenseLength, blockRange.end - groupDenseStart))
      units.push({
        index: `${key}#${group.start}`,
        chapterHref,
        text: group.text,
        startsBeforePage: groupStartsBefore,
        endsAfterPage: groupEndsAfter,
        sentences: unitSentences(group.text, localStart, localEnd),
      })
    })
  }
  return units
}

export interface ExtractOptions {
  /** 当前可见阅读区，用于按实际视口判断段落是否跨页 */
  viewerEl?: HTMLElement | null
}

interface ViewportClip { left: number; top: number; right: number; bottom: number }

function viewportClip(contents: any, viewerEl?: HTMLElement | null): ViewportClip | null {
  const doc = contents?.document as Document | undefined
  const frameEl = doc?.defaultView?.frameElement as HTMLElement | null
  if (!viewerEl || !frameEl) return null
  try {
    const viewerRect = viewerEl.getBoundingClientRect()
    const frameRect = frameEl.getBoundingClientRect()
    // 横向只取当前可见列；纵向用整页画布高度，窄屏上下布局在页内滚动不应被误判为跨页
    const clip = {
      left: Math.max(0, viewerRect.left - frameRect.left),
      top: 0,
      right: Math.min(frameRect.width, viewerRect.right - frameRect.left),
      bottom: frameRect.height,
    }
    return clip.right > clip.left && clip.bottom > clip.top ? clip : null
  } catch {
    return null
  }
}

function rectVisible(rect: DOMRect, clip: ViewportClip): boolean {
  return rect.width > 0 && rect.height > 0 &&
    rect.right > clip.left && rect.left < clip.right &&
    rect.bottom > clip.top && rect.top < clip.bottom
}

function rangeVisible(range: Range, clip: ViewportClip): boolean {
  try {
    return Array.from(range.getClientRects()).some(rect => rectVisible(rect, clip))
  } catch {
    return false
  }
}

/**
 * 块首/块尾字符是否在可见视口内。
 * CFI 在列边界处可能把整段都算进本页，这里用实际字符位置判断：
 * 首字符不可见 → 原文从上一页延续过来；末字符不可见 → 原文延续到下一页。
 */
function blockOriginFlags(block: Element, clip: ViewportClip | null) {
  if (!clip) return null
  const doc = block.ownerDocument as Document
  const walker = createTextWalker(block)
  const nodes: Text[] = []
  let node: Node | null = walker.nextNode()
  while (node) {
    if (node.nodeType === Node.TEXT_NODE && (node as Text).data.trim()) nodes.push(node as Text)
    node = walker.nextNode()
  }
  if (!nodes.length) return null
  const first = nodes[0]
  const last = nodes[nodes.length - 1]
  let firstAt = 0
  while (firstAt < first.data.length && /\s/.test(first.data[firstAt])) firstAt += 1
  let lastAt = last.data.length
  while (lastAt > 0 && /\s/.test(last.data[lastAt - 1])) lastAt -= 1
  if (firstAt >= first.data.length || lastAt <= 0) return null
  const firstRange = doc.createRange()
  firstRange.setStart(first, firstAt)
  firstRange.setEnd(first, Math.min(firstAt + 1, first.data.length))
  const lastRange = doc.createRange()
  lastRange.setStart(last, Math.max(0, lastAt - 1))
  lastRange.setEnd(last, lastAt)
  return {
    startsBeforePage: !rangeVisible(firstRange, clip),
    endsAfterPage: !rangeVisible(lastRange, clip),
  }
}

function denseText(value: string): string {
  return value.replace(/\s+/g, '')
}

/** 某个块在当前页实际可见的文字；只对部分可见的文本节点逐字符检查 */
function visibleTextOfBlock(block: Element, clip: ViewportClip): string {
  const doc = block.ownerDocument as Document
  const walker = createTextWalker(block)
  const pieces: string[] = []
  let node: Node | null = walker.nextNode()
  while (node) {
    if (node.nodeType === Node.TEXT_NODE && (node as Text).data) {
      const text = node as Text
      const nodeRange = doc.createRange()
      nodeRange.selectNodeContents(text)
      const rects = Array.from(nodeRange.getClientRects())
      if (rects.some(rect => rectVisible(rect, clip))) {
        if (rects.every(rect => rectVisible(rect, clip))) {
          pieces.push(text.data)
        } else {
          let run = ''
          for (let index = 0; index < text.data.length; index += 1) {
            const charRange = doc.createRange()
            charRange.setStart(text, index)
            charRange.setEnd(text, index + 1)
            if (rangeVisible(charRange, clip)) run += text.data[index]
            else if (run) { pieces.push(run); run = '' }
          }
          if (run) pieces.push(run)
        }
      }
      pieces.push('\n')
    }
    node = walker.nextNode()
  }
  return pieces.join('')
}

/** 块内可见部分在去空白正文中的起止位置 */
function visibleBlockRange(
  block: Element,
  clip: ViewportClip | null,
  text: string,
  flags: { startsBeforePage: boolean; endsAfterPage: boolean },
): { start: number; end: number } {
  const full = denseText(text)
  if (!clip || (!flags.startsBeforePage && !flags.endsAfterPage)) {
    return { start: 0, end: full.length }
  }
  const visible = denseText(visibleTextOfBlock(block, clip))
  if (!visible) return { start: 0, end: full.length }
  if (flags.startsBeforePage && !flags.endsAfterPage) {
    const at = full.lastIndexOf(visible)
    if (at >= 0) return { start: at, end: at + visible.length }
  }
  if (!flags.startsBeforePage && flags.endsAfterPage) {
    const at = full.indexOf(visible)
    if (at >= 0) return { start: at, end: at + visible.length }
  }
  if (flags.startsBeforePage && flags.endsAfterPage) {
    const at = full.indexOf(visible)
    if (at >= 0) return { start: at, end: at + visible.length }
  }
  return { start: 0, end: full.length }
}

/**
 * 把单元拆成句子，并按可见文字在单元内的起止位置判断每句来源页。
 * 可见范围之前 → 上一页；可见范围之后 → 下一页；句首/句尾越过边界也按对应侧处理。
 */
function unitSentences(text: string, visibleStart: number, visibleEnd: number): PageSentence[] {
  const spans = splitUnitSentences(text)
  let cursor = 0
  return spans.map(span => {
    const start = cursor
    const end = cursor + denseText(span.text).length
    cursor = end
    let origin: SentenceOrigin = 'current'
    if (visibleEnd > visibleStart) {
      if (end <= visibleStart) origin = 'prev'
      else if (start >= visibleEnd) origin = 'next'
      else if (start < visibleStart) origin = 'prev'
      else if (end > visibleEnd) origin = 'next'
    }
    return { text: span.text.trim(), origin }
  })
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

/**
 * 提取一个逻辑书页的可见文字与翻译单元。
 * 所有内容都只来自当前页的可见 CFI Range。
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
  let units: PageUnit[] = []

  if (startContents === endContents) {
    const pageRange = rangeInContents(startContents, startRange, endRange)
    text = collectTextFromRange(pageRange)
    units = collectUnitsForRange(startContents, pageRange, chapterHref, options.viewerEl)
  } else {
    // 跨章节书页：分别取首章尾段与末章首段，不跨 Document 设置 Range 端点
    const startPageRange = rangeFromStartToEndOfBody(startContents, startRange)
    const endPageRange = rangeFromStartOfBodyToEnd(endContents, endRange)
    text = [
      collectTextFromRange(startPageRange),
      collectTextFromRange(endPageRange),
    ].filter(Boolean).join('\n')
    units = [
      ...collectUnitsForRange(startContents, startPageRange, chapterHref, options.viewerEl),
      ...collectUnitsForRange(endContents, endPageRange, endChapterHref, options.viewerEl),
    ]
  }

  text = normalizeText(text)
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
    // 极端结构下没有可识别的块：退回整页可见文字作为一个单元
    units = [{
      index: 'range',
      chapterHref,
      text,
      startsBeforePage: false,
      endsAfterPage: false,
      sentences: splitUnitSentences(text).map(span => ({ text: span.text.trim(), origin: 'current' as const })),
    }]
    truncated = textTruncated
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
      truncated,
      units,
      atEnd: Boolean(location.atEnd),
    },
  }
}

export { rangeToPage, findContentsForCfi }
