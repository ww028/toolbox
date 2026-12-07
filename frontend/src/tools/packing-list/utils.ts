import type { ChecklistGroup, UncheckedItem } from './types'

export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `id-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export function countItems(groups: ChecklistGroup[]): number {
  return groups.reduce((sum, group) => sum + group.items.length, 0)
}

export function countPacked(groups: ChecklistGroup[], checked: Record<string, boolean>): number {
  let packed = 0
  for (const group of groups) {
    for (const item of group.items) {
      if (checked[item.id]) packed++
    }
  }
  return packed
}

export function sanitizeChecked(
  groups: ChecklistGroup[],
  checked: Record<string, boolean>,
): Record<string, boolean> {
  const known = new Set<string>()
  for (const group of groups) {
    for (const item of group.items) known.add(item.id)
  }
  const out: Record<string, boolean> = {}
  for (const [id, value] of Object.entries(checked)) {
    if (value && known.has(id)) out[id] = true
  }
  return out
}

export function collectUnchecked(
  groups: ChecklistGroup[],
  checked: Record<string, boolean>,
): UncheckedItem[] {
  const out: UncheckedItem[] = []
  for (const group of groups) {
    for (const item of group.items) {
      if (!checked[item.id]) {
        out.push({ groupName: group.name, itemName: item.name, qty: item.qty })
      }
    }
  }
  return out
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('zh-CN', { hour12: false })
}
