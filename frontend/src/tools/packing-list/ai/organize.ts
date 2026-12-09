import { ChecklistAiError } from '@/lib/api/checklist-ai'
import type { ChecklistGroup } from '../types'
import { newId } from '../utils'

export interface ParsedAiChecklist {
  name: string
  groups: ChecklistGroup[]
}

const CATEGORY_ORDER = ['证件', '电子设备', '衣物', '洗漱', '药品', '工作资料', '食物', '装备', '其他']

function extractJson(content: string): string {
  let text = content.trim()
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced) text = fenced[1].trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return text
  return text.slice(start, end + 1)
}

const CN_DIGITS: Record<string, number> = {
  一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
}

function chineseNumber(text: string): number | undefined {
  const match = text.match(/[一二两三四五六七八九十]+/)?.[0]
  if (!match) return undefined
  if (match === '十') return 10
  if (match.length === 1) return CN_DIGITS[match]
  if (match.startsWith('十')) return 10 + (CN_DIGITS[match[1]] ?? 0)
  if (match.endsWith('十')) return (CN_DIGITS[match[0]] ?? 1) * 10
  const [tens, units] = match.split('十')
  return (CN_DIGITS[tens] ?? 1) * 10 + (CN_DIGITS[units] ?? 0)
}

function normalizeQty(raw: unknown): string {
  const value = String(raw ?? '')
  const digits = value.match(/\d+/)?.[0]
  if (digits) {
    const parsed = Number(digits)
    return Number.isFinite(parsed) && parsed >= 1 ? String(Math.floor(parsed)) : '1'
  }
  const chinese = chineseNumber(value)
  return chinese && chinese >= 1 ? String(chinese) : '1'
}

/** 解析并清洗模型输出；任何不合法结构都整体失败，避免半截数据落库。 */
export function parseChecklistAiContent(content: string): ParsedAiChecklist {
  let data: any
  try {
    data = JSON.parse(extractJson(content))
  } catch {
    throw new ChecklistAiError('upstream', 'AI 返回的不是有效 JSON，请重试或换一个模型')
  }

  if (!data || typeof data !== 'object' || !Array.isArray(data.groups)) {
    throw new ChecklistAiError('upstream', 'AI 返回的数据结构不正确，请重新识别')
  }

  const name = String(data.name ?? '').trim().slice(0, 64) || '出行清单'
  const groups: ChecklistGroup[] = []

  for (const rawGroup of data.groups) {
    if (!rawGroup || typeof rawGroup !== 'object') continue
    const groupName = String(rawGroup.name ?? '').trim() || '其他'
    const items = Array.isArray(rawGroup.items) ? rawGroup.items : []
    const merged = new Map<string, { name: string; qty: number }>()

    for (const rawItem of items) {
      if (!rawItem || typeof rawItem !== 'object') continue
      const itemName = String(rawItem.name ?? '').trim()
      if (!itemName) continue
      const key = itemName.toLowerCase()
      const qty = Number(normalizeQty(rawItem.qty))
      const current = merged.get(key)
      if (current) {
        current.qty += qty
      } else {
        merged.set(key, { name: itemName, qty })
      }
    }

    if (merged.size === 0) continue
    groups.push({
      id: newId(),
      name: groupName,
      items: [...merged.values()].map((item) => ({
        id: newId(),
        name: item.name,
        qty: String(item.qty),
      })),
    })
  }

  if (groups.length === 0) {
    throw new ChecklistAiError('empty', '没有识别到物品，请检查文本内容后再试')
  }

  groups.sort((a, b) => {
    const ai = CATEGORY_ORDER.indexOf(a.name)
    const bi = CATEGORY_ORDER.indexOf(b.name)
    return (ai === -1 ? CATEGORY_ORDER.length : ai) - (bi === -1 ? CATEGORY_ORDER.length : bi)
  })

  return { name, groups }
}
