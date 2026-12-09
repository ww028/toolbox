import wenyanPromptText from '../../../../../backend/internal/api/readingprompt/prompt.txt?raw'
import wenyanPromptVersion from '../../../../../backend/internal/api/readingprompt/version.txt?raw'
import translatePromptText from '../../../../../backend/internal/api/readingprompt/translate.txt?raw'
import translatePromptVersion from '../../../../../backend/internal/api/readingprompt/translate.version.txt?raw'

/** 与 Go 侧 embed 的 readingprompt 保持同一份源文件 */
export type AiProfile = 'wenyan' | 'translate'

export const PROMPT_TEXTS: Record<AiProfile, string> = {
  wenyan: wenyanPromptText.trim(),
  translate: translatePromptText.trim(),
}

export const PROMPT_VERSIONS: Record<AiProfile, string> = {
  wenyan: wenyanPromptVersion.trim(),
  translate: translatePromptVersion.trim(),
}

export interface ReadingUnitInput {
  index: number
  text: string
}

export interface ReadingInput {
  profile: AiProfile
  bookTitle: string
  units: ReadingUnitInput[]
}

export interface ChatMessage {
  role: 'system' | 'user'
  content: string
}

export function buildUserMessage(input: ReadingInput): string {
  const unitBlock = input.units
    .map((unit, index) => `【单元${index + 1}】\n${unit.text}`)
    .join('\n\n')
  return `【书名】${input.bookTitle}\n【待译单元】\n${unitBlock}`
}

export function buildMessages(input: ReadingInput): ChatMessage[] {
  return [
    { role: 'system', content: PROMPT_TEXTS[input.profile] },
    { role: 'user', content: buildUserMessage(input) },
  ]
}

const TRANSLATION_MARK = '【译文】'
const NOTE_MARK = '【短注】'

/** 流式过程中末尾可能只有半个标记，先扣住不显示，避免闪出「【短」 */
function trimPartialMark(value: string): string {
  for (const mark of [TRANSLATION_MARK, NOTE_MARK]) {
    for (let i = 1; i < mark.length; i += 1) {
      if (value.endsWith(mark.slice(0, i))) return value.slice(0, -i)
    }
  }
  return value
}

function trimPartialUnitMark(value: string): string {
  const match = value.match(/【单元\s*\d*$/)
  if (match?.index !== undefined) return value.slice(0, match.index)
  return value
}

export interface ParsedReading {
  translation: string
  note: string
}

export interface ParsedSentence {
  index: number
  translation: string
}

export interface ParsedUnit extends ParsedReading {
  index: number
  sentences: ParsedSentence[]
}

export interface ParsedUnitOutput {
  units: ParsedUnit[]
  /** 模型没有按【单元N】输出时的整段回退；此时不写单元缓存 */
  fallback: ParsedReading | null
  complete: boolean
  /** 本批是否按【句N】给出了句级译文 */
  sentenceAligned: boolean
}

/**
 * 解析模型输出。标记缺失时整段按译文展示；流式过程中扣住半个标记。
 * 不解析 Markdown / HTML，保持纯文本。
 */
export function parseReading(raw: string, streaming = false): ParsedReading {
  let body = raw.replace(/^\s+/, '')
  const translationAt = body.indexOf(TRANSLATION_MARK)
  if (translationAt >= 0) body = body.slice(translationAt + TRANSLATION_MARK.length)

  let note = ''
  const noteAt = body.indexOf(NOTE_MARK)
  if (noteAt >= 0) {
    note = body.slice(noteAt + NOTE_MARK.length)
    body = body.slice(0, noteAt)
  }

  let translation = body.trim()
  note = note.trim()
  if (streaming) {
    translation = trimPartialMark(translation).trimEnd()
    note = trimPartialMark(note).trimEnd()
  }
  return { translation, note }
}

const UNIT_MARK = /【单元\s*(\d+)】/g
const SENTENCE_MARK = /【句\s*(\d+)】/g

function trimPartialSentenceMark(value: string): string {
  const match = value.match(/【句\s*\d*$/)
  if (match?.index !== undefined) return value.slice(0, match.index)
  return value
}

function stripTranslationMark(value: string): string {
  let result = value.trimStart()
  if (result.startsWith(TRANSLATION_MARK)) result = result.slice(TRANSLATION_MARK.length)
  return result.trim()
}

interface ParsedUnitContent extends ParsedReading {
  sentences: ParsedSentence[]
}

/**
 * 解析【单元N】内部的【句N】译文。
 * 有句标记时返回逐句译文；没有时退回整段【译文】解析，调用方按整段着色。
 */
function parseSentenceSections(raw: string, streaming: boolean): ParsedUnitContent {
  let body = raw
  let note = ''
  const noteAt = body.indexOf(NOTE_MARK)
  if (noteAt >= 0) {
    note = body.slice(noteAt + NOTE_MARK.length)
    body = body.slice(0, noteAt)
    if (streaming) note = trimPartialMark(note).trimEnd()
  }
  body = body.replace(/^【单元\s*\d+】\s*/, '')

  const matches = [...body.matchAll(SENTENCE_MARK)]
  if (!matches.length) {
    const parsed = parseReading(raw, streaming)
    return { translation: parsed.translation, note: parsed.note, sentences: [] }
  }

  const sentences: ParsedSentence[] = []
  matches.forEach((match, position) => {
    const start = (match.index ?? 0) + match[0].length
    const end = position + 1 < matches.length ? (matches[position + 1].index ?? body.length) : body.length
    let content = body.slice(start, end)
    if (streaming && position === matches.length - 1) {
      content = trimPartialMark(trimPartialSentenceMark(content))
    }
    const translation = stripTranslationMark(content)
    if (translation) sentences.push({ index: Number(match[1]), translation })
  })

  return {
    translation: sentences.map(sentence => sentence.translation).join('\n'),
    note: note.trim(),
    sentences,
  }
}

/**
 * 解析按单元标记的输出。缺标记时返回整段回退，不把内容误当成某个单元。
 * 单元内优先按【句N】返回逐句译文；没有句标记时 sentences 为空，按整段回退。
 */
export function parseUnitOutput(raw: string, count: number, streaming = false): ParsedUnitOutput {
  if (count <= 0) return { units: [], fallback: null, complete: true, sentenceAligned: false }

  if (count === 1) {
    const match = /【单元\s*1】/.exec(raw)
    const content = match ? raw.slice(match.index + match[0].length) : raw
    const parsed = parseSentenceSections(streaming ? trimPartialUnitMark(content) : content, streaming)
    const hasContent = Boolean(parsed.translation || parsed.note)
    return {
      units: hasContent ? [{ index: 1, ...parsed }] : [],
      fallback: null,
      complete: hasContent,
      sentenceAligned: parsed.sentences.length > 0,
    }
  }

  const matches = [...raw.matchAll(UNIT_MARK)]
  if (!matches.length) {
    return { units: [], fallback: parseReading(raw, streaming), complete: false, sentenceAligned: false }
  }

  const units: ParsedUnit[] = []
  matches.forEach((match, position) => {
    const start = (match.index ?? 0) + match[0].length
    const end = position + 1 < matches.length ? (matches[position + 1].index ?? raw.length) : raw.length
    let content = raw.slice(start, end)
    if (streaming && position === matches.length - 1) content = trimPartialUnitMark(content)
    const parsed = parseSentenceSections(content, streaming)
    if (parsed.translation || parsed.note || parsed.sentences.length) {
      units.push({ index: Number(match[1]), ...parsed })
    }
  })

  return {
    units,
    fallback: null,
    complete: units.length === count,
    sentenceAligned: units.length > 0 && units.every(unit => unit.sentences.length > 0),
  }
}
