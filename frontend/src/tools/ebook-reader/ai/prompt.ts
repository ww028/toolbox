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
  before: string
  units: ReadingUnitInput[]
  pageEnd: string
  after: string
}

export interface ChatMessage {
  role: 'system' | 'user'
  content: string
}

export function buildUserMessage(input: ReadingInput): string {
  const unitBlock = input.units
    .map((unit, index) => `【单元${index + 1}】\n${unit.text}`)
    .join('\n\n')
  return `【书名】${input.bookTitle}\n【上文】\n${input.before}\n【待译单元】\n${unitBlock}\n【本页结束处】\n${input.pageEnd}\n【下文】\n${input.after}`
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

export interface ParsedUnit extends ParsedReading {
  index: number
}

export interface ParsedUnitOutput {
  units: ParsedUnit[]
  /** 模型没有按【单元N】输出时的整段回退；此时不写单元缓存 */
  fallback: ParsedReading | null
  complete: boolean
}

const UNIT_MARK = /【单元\s*(\d+)】/g

/**
 * 解析按单元标记的输出。缺标记时返回整段回退，不把内容误当成某个单元。
 * 流式过程中允许只解析出前几个单元。
 */
export function parseUnitOutput(raw: string, count: number, streaming = false): ParsedUnitOutput {
  if (count <= 0) return { units: [], fallback: null, complete: true }

  if (count === 1) {
    const match = /【单元\s*1】/.exec(raw)
    const content = match ? raw.slice(match.index + match[0].length) : raw
    const parsed = parseReading(streaming ? trimPartialUnitMark(content) : content, streaming)
    return {
      units: parsed.translation || parsed.note ? [{ index: 1, ...parsed }] : [],
      fallback: null,
      complete: Boolean(parsed.translation || parsed.note),
    }
  }

  const matches = [...raw.matchAll(UNIT_MARK)]
  if (!matches.length) {
    return { units: [], fallback: parseReading(raw, streaming), complete: false }
  }

  const units: ParsedUnit[] = []
  matches.forEach((match, position) => {
    const start = (match.index ?? 0) + match[0].length
    const end = position + 1 < matches.length ? (matches[position + 1].index ?? raw.length) : raw.length
    let content = raw.slice(start, end)
    if (streaming && position === matches.length - 1) content = trimPartialUnitMark(content)
    const parsed = parseReading(content, streaming)
    if (parsed.translation || parsed.note) units.push({ index: Number(match[1]), ...parsed })
  })

  return { units, fallback: null, complete: units.length === count }
}
