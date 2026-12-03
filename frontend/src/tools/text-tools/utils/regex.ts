export interface RegexMatch {
  start: number
  end: number
  text: string
  groups: string[]
}

export interface RegexHighlight {
  text: string
  matched: boolean
}

/** 收集匹配区间；非全局模式只取第一处，零长度匹配直接跳过。 */
export function collectMatches(
  pattern: string,
  flags: string,
  text: string,
  limit = 500,
): RegexMatch[] {
  if (!pattern) return []
  const global = flags.includes('g')
  const regex = new RegExp(pattern, global ? flags : `${flags}g`)
  const matches: RegexMatch[] = []
  let guard = 0

  while (guard < 100000) {
    guard += 1
    const match = regex.exec(text)
    if (!match) break
    if (match[0].length === 0) {
      if (regex.lastIndex === match.index) regex.lastIndex += 1
      continue
    }
    matches.push({
      start: match.index,
      end: match.index + match[0].length,
      text: match[0],
      groups: match.slice(1).map((group) => group ?? ''),
    })
    if (matches.length >= limit) break
    if (!global) break
  }

  return matches
}

export function buildHighlights(text: string, matches: RegexMatch[]): RegexHighlight[] {
  if (matches.length === 0) return [{ text, matched: false }]
  const segments: RegexHighlight[] = []
  let cursor = 0
  for (const match of matches) {
    if (match.start < cursor) continue
    if (match.start > cursor) segments.push({ text: text.slice(cursor, match.start), matched: false })
    segments.push({ text: text.slice(match.start, match.end), matched: true })
    cursor = match.end
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), matched: false })
  return segments
}
