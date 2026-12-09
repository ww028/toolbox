import { isLocalMode } from '@/lib/repo'
import { httpChecklistRepository } from '@/lib/api/checklists'
import { localChecklistRepository } from './local-store'
import type { ChecklistRepository } from './types'

/** 页面只依赖这个入口，不直接判断运行形态。 */
export const checklistRepository: ChecklistRepository = isLocalMode
  ? localChecklistRepository
  : httpChecklistRepository

export const checklistCapabilities = {
  canExport: true,
  canImport: isLocalMode,
  canShare: !isLocalMode,
}
