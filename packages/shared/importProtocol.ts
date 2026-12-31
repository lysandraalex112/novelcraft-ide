import { isRecord } from '../core/src/types'
import { resemblesCredential } from '../core/src/authorPrivacy'
import { importKinds, type ImportChoices, type ImportKind, type ImportPlanPreview } from '../core/src/importPlan'
import type { AuthorDefaults } from './authorProfile'

export const browseTargets = ['openBook', 'shelf', 'simulator', 'exchange', 'importFolder', 'importFiles', 'tavern'] as const
export type BrowseTarget = typeof browseTargets[number]
export type BrowsePathRequest = { type: 'browsePath'; target: BrowseTarget; scholar?: boolean }
export type StoragePresetOption = { id: string; label: string; path: string }
export type ImportInspectRequest = { type: 'importInspect'; scholar: boolean }
export type ImportInspectResult = { preview: ImportPlanPreview; scholar: boolean }
export type ImportConfirmRequest = {
  type: 'importConfirm'; revision: string; defaults: AuthorDefaults; title: string; previewId: string; choices: ImportChoices
}
export type ImportSetupState = {
  platform?: 'win32' | 'darwin' | 'linux'
  storagePresets?: StoragePresetOption[]
  importResult?: ImportInspectResult
  tavernSelection?: { id: string; count: number; name: string }
  openImport?: number
  mock?: boolean
}
export type ImportSetupRequest =
  | BrowsePathRequest | ImportInspectRequest
  | { type: 'chooseStorage'; id: string }
  | { type: 'clearTavern' }
  | { type: 'mockPlatform'; platform: 'win32' | 'darwin' | 'linux' }
  | { type: 'mockImport'; scene: 'A' | 'B' }

const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
const kinds = new Set<string>(importKinds)
const kind = (v: unknown): v is ImportKind => typeof v === 'string' && kinds.has(v)
const label = (v: unknown) => typeof v === 'string' && v.length <= 2048 && !/[\u0000-\u001f]/.test(v) && !resemblesCredential(v)
const presetId = (v: unknown) => typeof v === 'string' && /^[a-z0-9_-]{1,64}$/.test(v)
export const fingerprintId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const exact = (v: Record<string, unknown>, ...keys: string[]) =>
  Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))
const platform = (v: unknown) => v === 'win32' || v === 'darwin' || v === 'linux'

export function isImportSetupRequest(v: Record<string, unknown>): v is ImportSetupRequest {
  switch (v.type) {
    case 'browsePath':
      return browseTargets.some(t => t === v.target) && (exact(v, 'type', 'target') ||
        (exact(v, 'type', 'target', 'scholar') && typeof v.scholar === 'boolean'))
    case 'chooseStorage': return exact(v, 'type', 'id') && presetId(v.id)
    case 'importInspect': return exact(v, 'type', 'scholar') && typeof v.scholar === 'boolean'
    case 'clearTavern': return exact(v, 'type')
    case 'mockPlatform': return exact(v, 'type', 'platform') && platform(v.platform)
    case 'mockImport': return exact(v, 'type', 'scene') && (v.scene === 'A' || v.scene === 'B')
    default: return false
  }
}

export function isImportChoices(v: unknown): v is ImportChoices {
  return isRecord(v) && exact(v, 'onlyProse', 'skeleton', 'bgExtractWorld', 'bgAuditLoreDrift', 'followHabits', 'overrides') &&
    typeof v.onlyProse === 'boolean' && typeof v.skeleton === 'boolean' && typeof v.followHabits === 'boolean' &&
    typeof v.bgExtractWorld === 'boolean' && typeof v.bgAuditLoreDrift === 'boolean' &&
    !(v.bgExtractWorld && v.bgAuditLoreDrift) && !(v.onlyProse && (v.skeleton || v.bgExtractWorld || v.bgAuditLoreDrift)) &&
    Array.isArray(v.overrides) && v.overrides.length <= 5000 &&
    v.overrides.every(o => isRecord(o) && exact(o, 'id', 'kind') && fingerprintId(o.id) && kind(o.kind)) &&
    new Set(v.overrides.map(o => o.id)).size === v.overrides.length
}

const metrics = ['chapters', 'words', 'corner', 'curly', 'indented', 'paragraphs']
export function isImportInspectResult(v: unknown): v is ImportInspectResult {
  if (!isRecord(v) || !exact(v, 'preview', 'scholar') || typeof v.scholar !== 'boolean' || !isRecord(v.preview)) return false
  const p = v.preview, h = p.habits
  return exact(p, 'id', 'sourceId', 'name', 'title', 'files', 'habits', 'skipped') && fingerprintId(p.id) && fingerprintId(p.sourceId) &&
    label(p.name) && label(p.title) && count(p.skipped) && isRecord(h) && metrics.every(k => count(h[k])) && count(h.average) &&
    (h.quoteStyle === undefined || h.quoteStyle === 'curly' || h.quoteStyle === 'corner') &&
    (h.indent === undefined || typeof h.indent === 'boolean') &&
    Array.isArray(p.files) && p.files.length <= 5000 && p.files.every(f =>
      isRecord(f) && exact(f, 'id', 'name', 'kind', 'choices', 'encoding', 'counts', 'cards', 'supplement') &&
      typeof f.supplement === 'boolean' && (!f.supplement || f.kind === 'tavern') &&
      fingerprintId(f.id) && label(f.name) && kind(f.kind) && Array.isArray(f.choices) &&
      f.choices.every(kind) && f.choices.includes(f.kind) && label(f.encoding) && count(f.cards) &&
      isRecord(f.counts) && exact(f.counts, ...metrics) && Object.values(f.counts).every(count)) &&
    new Set(p.files.map(f => f.id)).size === p.files.length
}

export function validImportSetupState(v: Record<string, unknown>) {
  const card = v.tavernSelection
  return (v.mock === undefined || typeof v.mock === 'boolean') &&
    (v.openImport === undefined || count(v.openImport)) &&
    (v.platform === undefined || platform(v.platform)) &&
    (v.storagePresets === undefined || (Array.isArray(v.storagePresets) && v.storagePresets.every(o =>
      isRecord(o) && exact(o, 'id', 'label', 'path') && presetId(o.id) && label(o.label) && label(o.path)))) &&
    (v.importResult === undefined || isImportInspectResult(v.importResult)) &&
    (card === undefined || (isRecord(card) && exact(card, 'id', 'name', 'count') && fingerprintId(card.id) && count(card.count) && label(card.name)))
}
