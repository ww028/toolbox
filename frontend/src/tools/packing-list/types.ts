export interface ChecklistItem {
  id: string
  name: string
  qty?: string
}

export interface ChecklistGroup {
  id: string
  name: string
  items: ChecklistItem[]
}

export interface RunSummary {
  id: number
  completedAt: string
  total: number
  packed: number
  uncheckedCount: number
}

export interface Checklist {
  id: number
  name: string
  groups: ChecklistGroup[]
  revision: number
  checked: Record<string, boolean>
  startedAt: string | null
  createdAt: string
  updatedAt: string
  itemCount: number
  packedCount: number
  lastRun: RunSummary | null
}

export interface UncheckedItem {
  groupName: string
  itemName: string
  qty?: string
}

export interface ChecklistRun extends RunSummary {
  checklistId: number
  checklistName: string
  startedAt: string | null
  unchecked: UncheckedItem[]
}

export interface ChecklistDraft {
  name: string
  groups: ChecklistGroup[]
}

export interface ImportResult {
  imported: number
}

export interface ChecklistRepository {
  list(): Promise<Checklist[]>
  get(id: number): Promise<Checklist>
  create(draft: ChecklistDraft): Promise<Checklist>
  update(id: number, draft: ChecklistDraft, baseRevision: number): Promise<Checklist>
  remove(id: number): Promise<void>
  saveState(id: number, checked: Record<string, boolean>): Promise<Checklist>
  resetState(id: number): Promise<void>
  complete(id: number): Promise<ChecklistRun>
  listRuns(id: number): Promise<ChecklistRun[]>
  removeRun(id: number, runId: number): Promise<void>
  exportAll?(): Promise<Blob>
  importAll?(file: File): Promise<ImportResult>
}
