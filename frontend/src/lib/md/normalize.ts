const UNICODE_SPACES = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/
const ORDERED_LINE = /^([ \t]*(?:>[ \t]*)*)(\d{1,9})([.。．)）])([ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]+)/
const BULLET_LINE = /^([ \t]*(?:>[ \t]*)*)([-+*])([ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]+)/
const FENCE_LINE = /^\s*(`{3,}|~{3,})/

/**
 * 兼容中文输入法常见的全角列表写法：
 * `1.　内容`、`1。　内容`、`-　内容` 里的全角空格、全角句点归一化为 ASCII。
 * 只处理行首列表标记后的分隔字符，并保持字符数不变，
 * 避免影响任务勾选、目录等依赖原文偏移的逻辑；代码围栏内不处理。
 */
export function normalizeMarkdown(markdown: string): string {
  let fence = ''
  return markdown
    .split('\n')
    .map((line) => {
      const fenceMatch = FENCE_LINE.exec(line)
      if (fenceMatch) {
        const marker = fenceMatch[1][0]
        if (!fence) fence = marker
        else if (fence === marker) fence = ''
        return line
      }
      if (fence) return line

      const ordered = ORDERED_LINE.exec(line)
      if (ordered) {
        const [, prefix, digits, delimiter, spaces] = ordered
        const ascii = delimiter === '。' || delimiter === '．' ? '.' : delimiter === '）' ? ')' : delimiter
        if (ascii !== delimiter || UNICODE_SPACES.test(spaces)) {
          return `${prefix}${digits}${ascii}${' '.repeat(spaces.length)}${line.slice(ordered[0].length)}`
        }
        return line
      }

      const bullet = BULLET_LINE.exec(line)
      if (bullet) {
        const [, prefix, marker, spaces] = bullet
        if (UNICODE_SPACES.test(spaces)) {
          return `${prefix}${marker}${' '.repeat(spaces.length)}${line.slice(bullet[0].length)}`
        }
      }

      return line
    })
    .join('\n')
}
