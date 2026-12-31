import {
  fingerprintId, isImportChoices, isImportSetupRequest, validImportSetupState,
  type ImportConfirmRequest, type ImportSetupRequest, type ImportSetupState,
} from './importProtocol'
import { resemblesCredential } from '../core/src/authorPrivacy'
import { isRecord } from '../core/src/types'
import {
  antiAiLevels, creatorPersonas, creatorPersona, citationModes, lightCardModes,
  type CreatorPersona, type LightCardMode, type CitationMode,
  authorLayouts,
  creativeModes,
  disciplineKeys,
  fontNames,
  genreKeys,
  markModeNames,
  modelProviderPresets,
  measureNames,
  paperNames,
  paragraphGapNames,
  povPresets,
  proseStyleKeys,
  quoteStyleNames,
  silentCheckKinds,
  silentTriggerModes,
  ticketPolicies,
  tokenBudgets,
  type AntiAiLevel,
  type AuthorLayout,
  type CreativeMode,
  type DisciplineKey,
  type FontKind,
  type GenreKey,
  type MarkModeKind,
  type MeasureKind,
  type PaperTheme,
  type ParagraphGapKind,
  type PovPreset,
  type ProseStyleKey,
  type QuoteStyleKind,
  type SilentCheckKind,
  type SilentTriggerMode,
  type TicketPolicy,
  type TokenBudget,
} from './authorPresets'

export {
  authorLayouts,
  fontNames,
  paperNames,
  measureNames,
  paragraphGapNames,
  quoteStyleNames,
  markModeNames,
  creativeModes,
  genreKeys,
  proseStyleKeys,
  antiAiLevels,
  disciplineKeys,
  silentCheckKinds,
  silentTriggerModes,
  ticketPolicies,
  tokenBudgets,
}
export type {
  AuthorLayout,
  PaperTheme,
  FontKind,
  MeasureKind,
  ParagraphGapKind,
  QuoteStyleKind,
  MarkModeKind,
  CreativeMode,
  GenreKey,
  PovPreset,
  ProseStyleKey,
  AntiAiLevel,
  DisciplineKey,
  SilentCheckKind,
  SilentTriggerMode,
  TicketPolicy,
  TokenBudget,
}

export const locationKeys = ['shelf', 'simulator', 'exchange'] as const
export const setupActions = [
  'configure',
  'configureFlash',
  'environment',
  'disable',
  'testModel',
  'importTavern',
  'tickets',
  'card',
  'importResult',
  'locateSimulator',
] as const

export type AuthorPaths = Record<typeof locationKeys[number], string>
export type TavernPreferences = {
  strictKnowledge: boolean
  voiceGuard: boolean
  dialogueTension: boolean
}
export type Paper = {
  theme: PaperTheme
  font: FontKind
  size: number
  line: number
  numbers: boolean
  indent: boolean
  trayDock: 'bottom' | 'right'
  measure: MeasureKind
  paragraphGap: ParagraphGapKind
  quoteStyle: QuoteStyleKind
  autoPunctuation: boolean
  notes: boolean
  markMode: MarkModeKind
}
export type AuthorDefaults = {
  persona: CreatorPersona
  onboardingCompleted: boolean
  showFirstChapterTips: boolean
  lightCardMode: LightCardMode
  citationMode: CitationMode
  palette: PaperTheme
  enableBookChecks: boolean
  layout: AuthorLayout
  foldPanels: boolean
  ideTheme: string
  syncPaperWithIde: boolean
  showStatusEntry: boolean
  paper: Paper
  template: 'novel' | 'academic'
  creativeMode: CreativeMode
  genres: GenreKey[]
  pov: PovPreset
  proseStyles: ProseStyleKey[]
  antiAi: AntiAiLevel
  tavern: TavernPreferences
  disciplines: DisciplineKey[]
  academicStrictness: 'standard' | 'strict'
  brief: { style: string; world: string; role: string; study: string }
  channel: 'subscription' | 'custom' | 'offline'
  silentTrigger: SilentTriggerMode
  silentChecks: SilentCheckKind[]
  ticketPolicy: TicketPolicy
  tokenBudget: TokenBudget
  notifyBadge: boolean
  autoGitCommitOnSnapshot: boolean
  format: 'json' | 'csv' | 'yaml'
}
export type AuthorProfile = {
  schema: 1
  revision: string
  defaults: AuthorDefaults
  paths: AuthorPaths
}
export type IdeThemeOption = {
  id: string
  label: string
  kind: 'dark' | 'light' | 'hc'
  bg?: string
  fg?: string
  side?: string
  accent?: string
}
// Chapters receive display and dispatch preferences only. Never expose the brief or local paths.
export type ChapterDefaults = Pick<AuthorDefaults, 'layout' | 'paper' | 'channel' | 'ticketPolicy' | 'tokenBudget'> & { revision: string }
export function chapterDefaults({ revision, defaults: d }: AuthorProfile): ChapterDefaults {
  return { revision, layout: d.layout, paper: d.paper, channel: d.channel, ticketPolicy: d.ticketPolicy, tokenBudget: d.tokenBudget }
}

export function newAuthorDefaults(layout: AuthorLayout = 'focus'): AuthorDefaults {
  const isAcademic = layout === 'research'
  return {
    persona: isAcademic ? 'scholar' : 'webnovel',
    onboardingCompleted: true,
    showFirstChapterTips: true,
    lightCardMode: 'simple',
    citationMode: 'inline',
    palette: 'host',
    enableBookChecks: false,
    layout,
    foldPanels: layout === 'focus',
    ideTheme: '',
    syncPaperWithIde: true,
    showStatusEntry: true,
    paper: {
      theme: 'host',
      font: 'song',
      size: layout === 'focus' ? 20 : 18,
      line: 2,
      indent: true,
      numbers: layout !== 'focus',
      trayDock: isAcademic ? 'right' : 'bottom',
      measure: layout === 'focus' ? 'narrow' : isAcademic ? 'wide' : 'standard',
      paragraphGap: 'normal',
      quoteStyle: 'curly',
      autoPunctuation: true,
      notes: !layout || layout !== 'focus',
      markMode: layout === 'focus' ? 'immerse' : isAcademic ? 'research' : 'write',
    },
    template: isAcademic ? 'academic' : 'novel',
    creativeMode: isAcademic ? 'academic' : 'novel',
    genres: ['historical'],
    pov: 'thirdLimited',
    proseStyles: isAcademic ? ['documentary'] : ['crisp'],
    antiAi: 'standard',
    tavern: {
      strictKnowledge: true,
      voiceGuard: true,
      dialogueTension: false,
    },
    disciplines: isAcademic ? ['humanities', 'stemSim'] : ['humanities'],
    academicStrictness: 'standard',
    brief: { style: '', world: '', role: '', study: '' },
    channel: 'subscription',
    silentTrigger: 'pause',
    silentChecks: ['punctuation', 'cliche', 'timeline', 'foreshadow', 'dataDrift'],
    ticketPolicy: 'askEveryTime',
    tokenBudget: 4800,
    notifyBadge: true,
    autoGitCommitOnSnapshot: true,
    format: 'json',
  }
}

// Fresh installs start with a quiet page. Existing profiles retain their paper and dispatch choices.
export function personaDefaults(persona: CreatorPersona): AuthorDefaults {
  const preset = creatorPersona[persona]
  const d = newAuthorDefaults(preset.layout)
  d.persona = persona
  d.onboardingCompleted = false
  d.palette = d.paper.theme = 'antigravity'
  d.syncPaperWithIde = false
  d.paper.quoteStyle = preset.quoteStyle
  d.genres = [preset.genre]
  d.silentTrigger = 'manual'
  if (persona !== 'scholar') d.silentChecks = d.silentChecks.filter(c => c !== 'dataDrift')
  return d
}

export type SetupState = ImportSetupState & {
  profile: AuthorProfile
  saved: boolean
  hasBook: boolean
  subscription: boolean
  modelStatus: string
  localCheck: boolean
  readOnly?: string
  ideThemes?: IdeThemeOption[]
  activeIdeTheme?: string
  suggestedShelfPath?: string
  pendingTicketCount?: number
  connectionTest?: { ok: boolean; message: string }
}

function isIdeThemeOption(v: unknown): v is IdeThemeOption {
  return (
    isRecord(v) &&
    typeof v.id === 'string' &&
    v.id.length <= 160 &&
    typeof v.label === 'string' &&
    v.label.length <= 160 &&
    choice(v.kind, ['dark', 'light', 'hc']) &&
    (v.bg === undefined || typeof v.bg === 'string') &&
    (v.fg === undefined || typeof v.fg === 'string') &&
    (v.side === undefined || typeof v.side === 'string') &&
    (v.accent === undefined || typeof v.accent === 'string')
  )
}

export function isSetupState(v: unknown): v is SetupState {
  return (
    isRecord(v) &&
    isAuthorProfile(v.profile) && validImportSetupState(v) &&
    typeof v.saved === 'boolean' &&
    typeof v.hasBook === 'boolean' &&
    typeof v.subscription === 'boolean' &&
    typeof v.modelStatus === 'string' &&
    typeof v.localCheck === 'boolean' &&
    (v.readOnly === undefined || typeof v.readOnly === 'string') &&
    (v.ideThemes === undefined || (Array.isArray(v.ideThemes) && v.ideThemes.every(isIdeThemeOption))) &&
    (v.activeIdeTheme === undefined || typeof v.activeIdeTheme === 'string') &&
    (v.suggestedShelfPath === undefined || typeof v.suggestedShelfPath === 'string') &&
    (v.pendingTicketCount === undefined || (typeof v.pendingTicketCount === 'number' && Number.isSafeInteger(v.pendingTicketCount) && v.pendingTicketCount >= 0)) &&
    (v.connectionTest === undefined || (isRecord(v.connectionTest) && typeof v.connectionTest.ok === 'boolean' && typeof v.connectionTest.message === 'string'))
  )
}

export type SetupRequest =
  | ImportSetupRequest | ImportConfirmRequest
  | { type: 'setupSave'; revision: string; defaults: AuthorDefaults; bookshelf: boolean }
  | { type: 'setupCreateBook'; revision: string; defaults: AuthorDefaults; title: string; includeBrief?: boolean; tavernId?: string }
  | { type: 'setupPreviewIdeTheme'; themeId: string }
  | { type: 'setupConfigureProvider'; presetId: string }
  | { type: 'setupLocation'; key: keyof AuthorPaths; clear: boolean }
  | { type: 'setupAction'; action: typeof setupActions[number] }
  | { type: 'setupSkip' }
  | { type: 'setupNarrowed' }

function shape(v: unknown, keys: string[]): v is Record<string, unknown> {
  return isRecord(v) && keys.length === Object.keys(v).length && keys.every(k => Object.hasOwn(v, k))
}
function choice<T extends string>(v: unknown, keys: readonly T[]): v is T {
  return typeof v === 'string' && (keys as readonly string[]).includes(v)
}
function validText(v: unknown, max: number) {
  return (
    typeof v === 'string' &&
    v.length <= max &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v) &&
    !resemblesCredential(v)
  )
}
function choiceList<T extends string>(v: unknown, keys: readonly T[], min: number, max: number): v is T[] {
  if (!Array.isArray(v) || v.length < min || v.length > max) return false
  const seen = new Set<string>()
  for (const item of v) {
    if (!choice(item, keys) || seen.has(item)) return false
    seen.add(item)
  }
  return true
}
function validPaper(v: unknown): v is Paper {
  return (
    shape(v, Object.keys(newAuthorDefaults().paper)) &&
    choice(v.theme, Object.keys(paperNames)) &&
    choice(v.font, Object.keys(fontNames)) &&
    typeof v.size === 'number' &&
    Number.isInteger(v.size) &&
    v.size >= 14 &&
    v.size <= 26 &&
    typeof v.line === 'number' &&
    v.line >= 1.5 &&
    v.line <= 2.6 &&
    Number.isInteger(Math.round(v.line * 10)) &&
    Math.abs(v.line * 10 - Math.round(v.line * 10)) < 1e-6 &&
    typeof v.numbers === 'boolean' &&
    typeof v.indent === 'boolean' &&
    choice(v.trayDock, ['bottom', 'right']) &&
    choice(v.measure, Object.keys(measureNames)) &&
    choice(v.paragraphGap, Object.keys(paragraphGapNames)) &&
    choice(v.quoteStyle, Object.keys(quoteStyleNames)) &&
    typeof v.autoPunctuation === 'boolean' &&
    typeof v.notes === 'boolean' &&
    choice(v.markMode, Object.keys(markModeNames))
  )
}
function validTavern(v: unknown): v is TavernPreferences {
  return (
    shape(v, ['strictKnowledge', 'voiceGuard', 'dialogueTension']) &&
    typeof v.strictKnowledge === 'boolean' &&
    typeof v.voiceGuard === 'boolean' &&
    typeof v.dialogueTension === 'boolean'
  )
}
function validDefaults(v: unknown): v is AuthorDefaults {
  return (
    shape(v, Object.keys(newAuthorDefaults())) &&
    choice(v.persona, creatorPersonas) && choice(v.lightCardMode, lightCardModes) &&
    choice(v.citationMode, citationModes) && choice(v.palette, Object.keys(paperNames)) &&
    typeof v.enableBookChecks === 'boolean' && typeof v.onboardingCompleted === 'boolean' &&
    typeof v.showFirstChapterTips === 'boolean' &&
    choice(v.layout, authorLayouts) &&
    typeof v.foldPanels === 'boolean' &&
    validText(v.ideTheme, 160) &&
    !/[\r\n\t]/.test(String(v.ideTheme)) &&
    typeof v.syncPaperWithIde === 'boolean' &&
    typeof v.showStatusEntry === 'boolean' &&
    validPaper(v.paper) &&
    choice(v.template, ['novel', 'academic']) &&
    choice(v.creativeMode, creativeModes) &&
    choiceList(v.genres, genreKeys, 1, 4) &&
    choice(v.pov, Object.keys(povPresets)) &&
    choiceList(v.proseStyles, proseStyleKeys, 0, 5) &&
    choice(v.antiAi, antiAiLevels) &&
    validTavern(v.tavern) &&
    choiceList(v.disciplines, disciplineKeys, 0, 4) &&
    choice(v.academicStrictness, ['standard', 'strict']) &&
    choice(v.channel, ['subscription', 'custom', 'offline']) &&
    choice(v.silentTrigger, silentTriggerModes) &&
    choiceList(v.silentChecks, silentCheckKinds, 0, 5) &&
    choice(v.ticketPolicy, ticketPolicies) &&
    typeof v.tokenBudget === 'number' &&
    (tokenBudgets as readonly number[]).includes(v.tokenBudget) &&
    typeof v.notifyBadge === 'boolean' &&
    typeof v.autoGitCommitOnSnapshot === 'boolean' &&
    choice(v.format, ['json', 'yaml', 'csv']) &&
    shape(v.brief, ['style', 'world', 'role', 'study']) &&
    Object.values(v.brief).every(t => validText(t, 500))
  )
}
function revision(v: unknown): v is string {
  return typeof v === 'string' && /^(?:[a-f0-9]{32}|initial)$/.test(v)
}

export function isAuthorProfile(v: unknown): v is AuthorProfile {
  return (
    shape(v, ['schema', 'revision', 'defaults', 'paths']) &&
    v.schema === 1 &&
    revision(v.revision) &&
    validDefaults(v.defaults) &&
    shape(v.paths, [...locationKeys]) &&
    Object.values(v.paths).every(p => validText(p, 2048) && !/[\r\n\t]/.test(String(p)))
  )
}

// Allow seamless read-upgrade of legacy Preview 25 schema:1 profiles that only had the original keys.
// Rejects unknown extra keys (like `apiKey`), wrong schema versions, or invalid field values.
export function hydrateLegacyAuthorProfile(raw: unknown): AuthorProfile | undefined {
  if (isAuthorProfile(raw)) return raw
  if (!shape(raw, ['schema', 'revision', 'defaults', 'paths']) || raw.schema !== 1 || !revision(raw.revision)) {
    return undefined
  }
  if (!isRecord(raw.defaults) || !isRecord(raw.defaults.paper)) return undefined
  const base = newAuthorDefaults(
    choice(raw.defaults.layout, authorLayouts) ? raw.defaults.layout : 'desk',
  )
  const added = ['persona', 'onboardingCompleted', 'showFirstChapterTips', 'lightCardMode', 'citationMode', 'palette', 'enableBookChecks']
  if (shape({ ...raw.defaults }, Object.keys(base).filter(k => !added.includes(k)))) {
    const next = { ...raw, defaults: { ...base, ...raw.defaults, palette: raw.defaults.paper.theme } }
    return isAuthorProfile(next) ? next : undefined
  }
  // Only upgrade a complete preview 25 profile. Missing or damaged settings stay read-only.
  if (!shape(raw.defaults, ['layout', 'foldPanels', 'paper', 'template', 'brief', 'channel', 'format']) ||
      !shape(raw.defaults.paper, ['theme','font','size','line','numbers','indent','trayDock'])) return
  if (choice(raw.defaults.paper.theme, Object.keys(paperNames))) base.palette = raw.defaults.paper.theme as PaperTheme
  base.syncPaperWithIde = raw.defaults.paper.theme === 'host'
  base.silentTrigger = 'save'
  base.silentChecks = ['punctuation']
  const allowedDefaults = new Set(Object.keys(base))
  if (Object.keys(raw.defaults).some(k => !allowedDefaults.has(k))) return undefined
  const allowedPaper = new Set(Object.keys(base.paper))
  if (Object.keys(raw.defaults.paper).some(k => !allowedPaper.has(k))) return undefined
  const merged: unknown = {
    schema: 1,
    revision: raw.revision,
    defaults: {
      ...base,
      ...raw.defaults,
      paper: { ...base.paper, ...raw.defaults.paper },
    },
    paths: raw.paths,
  }
  return isAuthorProfile(merged) ? merged : undefined
}

const providerIds = modelProviderPresets.map(p => p.id)

export function isSetupRequest(v: unknown): v is SetupRequest {
  if (!isRecord(v)) return false
  switch (v.type) {
    case 'importConfirm':
      return shape(v, ['type', 'revision', 'defaults', 'title', 'previewId', 'choices']) &&
        revision(v.revision) && validDefaults(v.defaults) && fingerprintId(v.previewId) && isImportChoices(v.choices) &&
        validText(v.title, 100) && typeof v.title === 'string' && Boolean(v.title.trim()) && !/[\r\n\t\\/:*?"<>|]/.test(v.title)
    case 'setupSave':
      return (
        shape(v, ['type', 'revision', 'defaults', 'bookshelf']) &&
        revision(v.revision) &&
        validDefaults(v.defaults) &&
        typeof v.bookshelf === 'boolean'
      )
    case 'setupCreateBook':
      return (
        (!('includeBrief' in v) || typeof v.includeBrief === 'boolean') &&
        (!('tavernId' in v) || v.tavernId === '' || fingerprintId(v.tavernId)) &&
        shape(v, ['type', 'revision', 'defaults', 'title', ...('includeBrief' in v ? ['includeBrief'] : []), ...('tavernId' in v ? ['tavernId'] : [])]) &&
        revision(v.revision) &&
        validDefaults(v.defaults) &&
        validText(v.title, 100) &&
        typeof v.title === 'string' &&
        Boolean(v.title.trim()) &&
        !/[\r\n\t\\/:*?"<>|]/.test(v.title)
      )
    case 'setupPreviewIdeTheme':
      return (
        shape(v, ['type', 'themeId']) &&
        validText(v.themeId, 160) &&
        typeof v.themeId === 'string' &&
        !/[\r\n\t]/.test(v.themeId)
      )
    case 'setupConfigureProvider':
      return shape(v, ['type', 'presetId']) && choice(v.presetId, providerIds)
    case 'setupLocation':
      return shape(v, ['type', 'key', 'clear']) && choice(v.key, locationKeys) && typeof v.clear === 'boolean'
    case 'setupAction':
      return shape(v, ['type', 'action']) && choice(v.action, setupActions)
    case 'setupNarrowed':
    case 'setupSkip':
      return shape(v, ['type'])
    default:
      return isImportSetupRequest(v)
  }
}
