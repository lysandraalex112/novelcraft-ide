import { entryFromText, splitFrontmatter } from './codec'
import {
  isRecord,
  type EntityDocument,
  type EntityDraft,
  type EntityStateRow,
  type EntityTimelineEvent,
  type EntryRelation,
  type EntryVariant,
} from './types'
import {
  inspectFrontmatterRaw,
  removeFrontmatterKey,
  updateFrontmatterBoolean,
  updateFrontmatterRelations,
  updateFrontmatterScalar,
  updateFrontmatterStringList,
  updateFrontmatterStringMap,
  updateFrontmatterTimeline,
} from './yaml'

const KNOWN_ENTITY_KEYS = new Set([
  'id',
  'name',
  'type',
  'kind',
  'originalTerm',
  'original',
  'summary',
  'status',
  'availableFromChapter',
  'aliases',
  'explicit',
  'matchMode',
  'excludePatterns',
  'currentState',
  'relations',
  'dependsOn',
  'supports',
  'contradicts',
  'refines',
  'cites',
  'resolves',
  'variants',
  'dataBindings',
  'dataFile',
  'dataKey',
  'expectedValue',
  'unit',
  'tolerance',
  'generatedBy',
  'label',
  'origin',
  'timeline',
])

function slugId(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_-]+/gu, '')
    .toLowerCase()
}

function splitBodyHeadingVariants(body: string): {
  intro: string
  variants: EntryVariant[]
  hasHeadingVariants: boolean
} {
  const normalized = body.replace(/\r\n?/g, '\n').trim()
  if (!normalized) return { intro: '', variants: [], hasHeadingVariants: false }

  const lines = normalized.split('\n')
  const sections: { heading: string; content: string[] }[] = []
  const intro: string[] = []
  let current: { heading: string; content: string[] } | null = null
  let inFence = false

  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) inFence = !inFence
    const h2 = !inFence ? line.match(/^##\s+(.+?)\s*$/) : null
    if (h2) {
      if (current) sections.push(current)
      current = { heading: h2[1], content: [] }
    } else if (current) {
      current.content.push(line)
    } else {
      intro.push(line)
    }
  }
  if (current) sections.push(current)

  if (sections.length < 2) {
    return { intro: '', variants: [], hasHeadingVariants: false }
  }

  const variants: EntryVariant[] = sections.map((sec, idx) => {
    const parts = sec.heading.split(/\s*[·｜|]\s*/)
    const label = parts[0].trim()
    const locus = parts[1]?.trim() || undefined
    const text = sec.content.join('\n').trim()
    const id = slugId(label) || `v${idx + 1}`
    return { id, label, locus, text }
  })

  return {
    intro: intro.join('\n').trim(),
    variants,
    hasHeadingVariants: variants.length >= 2,
  }
}

function sameStringArray(a: string[], b: string[]): boolean {
  const ca = a.map((s) => s.trim()).filter(Boolean)
  const cb = b.map((s) => s.trim()).filter(Boolean)
  return ca.length === cb.length && ca.every((v, i) => v === cb[i])
}

function sameStateRows(a: EntityStateRow[], b: EntityStateRow[]): boolean {
  const ca = a.map((r) => ({ key: r.key.trim(), value: r.value })).filter((r) => r.key.length > 0)
  const cb = b.map((r) => ({ key: r.key.trim(), value: r.value })).filter((r) => r.key.length > 0)
  return ca.length === cb.length && ca.every((r, i) => r.key === cb[i].key && r.value === cb[i].value)
}

function sameRelations(a: EntryRelation[], b: EntryRelation[]): boolean {
  const clean = (list: EntryRelation[]) =>
    list
      .map((r) => ({ kind: r.kind, target: r.target.trim(), label: r.label?.trim() || '' }))
      .filter((r) => r.target.length > 0)
  const ca = clean(a)
  const cb = clean(b)
  return (
    ca.length === cb.length &&
    ca.every((r, i) => r.kind === cb[i].kind && r.target === cb[i].target && r.label === cb[i].label)
  )
}

function sameVariants(a: EntryVariant[], b: EntryVariant[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (v, i) =>
        v.label.trim() === b[i].label.trim() &&
        (v.locus?.trim() ?? '') === (b[i].locus?.trim() ?? '') &&
        v.text.replace(/\r\n?/g, '\n').trim() === b[i].text.replace(/\r\n?/g, '\n').trim(),
    )
  )
}

function sameTimelineEvents(a?: EntityTimelineEvent[], b?: EntityTimelineEvent[]): boolean {
  const norm = (list?: EntityTimelineEvent[]) =>
    (list ?? [])
      .map((ev) => ({
        id: ev.id.trim(),
        kind: ev.kind,
        chapter: ev.chapter?.trim() || '',
        scene: ev.scene?.trim() || '',
        storyTime: typeof ev.storyTime === 'number' && Number.isFinite(ev.storyTime) ? ev.storyTime : null,
        storyTimeLabel: ev.storyTimeLabel?.trim() || '',
        branch: ev.branch?.trim() || '',
        summary: ev.summary.trim(),
        keyword: ev.keyword?.trim() || '',
        fields: Object.entries(ev.fields ?? {})
          .map(([k, v]) => [k.trim(), String(v).trim()] as const)
          .filter(([k]) => k.length > 0)
          .sort((x, y) => x[0].localeCompare(y[0])),
        knownBy: (ev.knownBy ?? []).map((s) => s.trim()).filter(Boolean),
        sourceLine: typeof ev.sourceLine === 'number' ? ev.sourceLine : null,
        verified: ev.verified !== false,
      }))
      .filter((ev) => ev.summary.length > 0 || ev.fields.length > 0)
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b))
}

export function parseEntityDocument(
  rawText: string,
  fallback: string,
  sourcePath?: string,
): EntityDocument {
  const { header, meta, body } = splitFrontmatter(rawText)
  const detected = rawText.match(/\r?\n/)?.[0]
  const eol: '\n' | '\r\n' = detected === '\r\n' ? '\r\n' : '\n'
  const entry = entryFromText(rawText, fallback, sourcePath)
  const inspected = inspectFrontmatterRaw(header)
  const unknownKeys = inspected.keys.filter((k) => !KNOWN_ENTITY_KEYS.has(k))
  const variantsInFrontmatter = Array.isArray(meta.variants) && meta.variants.length > 0

  const currentState: EntityStateRow[] = []
  if (isRecord(meta.currentState)) {
    for (const [k, v] of Object.entries(meta.currentState)) {
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        currentState.push({ key: k, value: String(v) })
      } else if (v === null) {
        currentState.push({ key: k, value: '' })
      }
    }
  }

  const normalizedBody = body.replace(/\r\n?/g, '\n').replace(/^\n+/, '').replace(/\n+$/, '')
  const split = variantsInFrontmatter
    ? { intro: '', variants: entry.variants ?? [], hasHeadingVariants: false }
    : splitBodyHeadingVariants(body)

  const draft: EntityDraft = {
    id: typeof meta.id === 'string' ? meta.id : '',
    name: typeof meta.name === 'string' ? meta.name : entry.name,
    type: typeof meta.type === 'string' ? meta.type : '',
    kind: typeof meta.kind === 'string' ? meta.kind : '',
    originalTerm:
      typeof meta.originalTerm === 'string'
        ? meta.originalTerm
        : typeof meta.original === 'string'
          ? meta.original
          : '',
    summary: typeof meta.summary === 'string' ? meta.summary : '',
    status: typeof meta.status === 'string' ? meta.status : '',
    availableFromChapter: typeof meta.availableFromChapter === 'string' ? meta.availableFromChapter : '',
    aliases: Array.isArray(meta.aliases)
      ? meta.aliases.filter((v): v is string => typeof v === 'string')
      : [],
    explicit: meta.explicit === true || meta.matchMode === 'explicit',
    excludePatterns: Array.isArray(meta.excludePatterns)
      ? meta.excludePatterns.filter((v): v is string => typeof v === 'string')
      : [],
    currentState,
    relations: entry.relations ? entry.relations.map((r) => ({ ...r })) : [],
    timeline: entry.timeline
      ? entry.timeline.map((ev) => ({
          ...ev,
          fields: ev.fields ? { ...ev.fields } : undefined,
          knownBy: ev.knownBy ? [...ev.knownBy] : undefined,
        }))
      : [],
    body: normalizedBody,
    variantIntro: split.intro,
    variants: split.variants.map((v) => ({ ...v })),
    useHeadingVariants: split.hasHeadingVariants,
  }

  return {
    entry,
    draft,
    sourcePath,
    eol,
    unknownKeys,
    hasComments: inspected.hasComments,
    hasComplexHeader: inspected.hasComplexHeader,
    variantsInFrontmatter,
  }
}

function serializeHeadingVariants(intro: string, variants: EntryVariant[], eol: '\n' | '\r\n'): string {
  const blocks: string[] = []
  const cleanIntro = intro.replace(/\r\n?/g, '\n').trim()
  if (cleanIntro) blocks.push(cleanIntro.replace(/\n/g, eol))
  for (const v of variants) {
    const label = v.label.trim()
    if (!label) continue
    const locus = v.locus?.trim()
    const heading = locus ? `## ${label} · ${locus}` : `## ${label}`
    const text = v.text.replace(/\r\n?/g, '\n').trim().replace(/\n/g, eol)
    blocks.push(text ? `${heading}${eol}${text}` : heading)
  }
  return blocks.join(eol + eol)
}

/**
 * Losslessly patches an entity/source Markdown document:
 * - Returns byte-for-byte identical rawText if nothing changed.
 * - Updates only modified YAML frontmatter fields while preserving comments,
 *   key order, unknown custom fields, BOM, and CRLF/LF endings.
 * - Throws a clear Chinese error if frontmatter uses complex YAML features
 *   (anchors, aliases, duplicate keys, flow root) rather than silently corrupting it.
 */
export function patchEntityDocument(
  rawText: string,
  nextDraft: EntityDraft,
  fallback: string,
  sourcePath?: string,
): string {
  const prevDoc = parseEntityDocument(rawText, fallback, sourcePath)
  const prev = prevDoc.draft
  const eol = prevDoc.eol
  const { header: origHeader, meta, body: origBody } = splitFrontmatter(rawText)
  const hadBomWithoutHeader = !origHeader && rawText.startsWith('\uFEFF')
  const rawBody = hadBomWithoutHeader ? origBody.slice(1) : origBody

  let nextHeader = origHeader

  const patchOptionalScalar = (key: string, prevVal: string, nextVal: string) => {
    const trimmed = nextVal.trim()
    if (trimmed === prevVal.trim()) return
    if (trimmed) {
      nextHeader = updateFrontmatterScalar(nextHeader, key, trimmed, eol)
    } else {
      nextHeader = removeFrontmatterKey(nextHeader, key, eol)
    }
  }

  // Required/primary display name
  if (nextDraft.name.trim() !== prev.name.trim() || (!('name' in meta) && nextDraft.name.trim() && nextDraft.name.trim() !== fallback)) {
    const val = nextDraft.name.trim() || fallback
    nextHeader = updateFrontmatterScalar(nextHeader, 'name', val, eol)
  }

  patchOptionalScalar('id', prev.id, nextDraft.id)
  patchOptionalScalar('type', prev.type, nextDraft.type)
  patchOptionalScalar('kind', prev.kind, nextDraft.kind)

  const origTermKey = typeof meta.originalTerm !== 'string' && typeof meta.original === 'string' ? 'original' : 'originalTerm'
  patchOptionalScalar(origTermKey, prev.originalTerm, nextDraft.originalTerm)

  patchOptionalScalar('summary', prev.summary, nextDraft.summary)
  patchOptionalScalar('status', prev.status, nextDraft.status)
  patchOptionalScalar('availableFromChapter', prev.availableFromChapter, nextDraft.availableFromChapter)

  if (nextDraft.explicit !== prev.explicit) {
    if (!nextDraft.explicit && meta.matchMode === 'explicit') {
      nextHeader = removeFrontmatterKey(nextHeader, 'matchMode', eol)
    }
    if (nextDraft.explicit || 'explicit' in meta) {
      nextHeader = updateFrontmatterBoolean(nextHeader, 'explicit', nextDraft.explicit, eol)
    }
  }

  if (!sameStringArray(prev.aliases, nextDraft.aliases)) {
    nextHeader = updateFrontmatterStringList(nextHeader, 'aliases', nextDraft.aliases, eol)
  }

  if (!sameStringArray(prev.excludePatterns, nextDraft.excludePatterns)) {
    nextHeader = updateFrontmatterStringList(nextHeader, 'excludePatterns', nextDraft.excludePatterns, eol)
  }

  if (!sameStateRows(prev.currentState, nextDraft.currentState)) {
    nextHeader = updateFrontmatterStringMap(nextHeader, 'currentState', nextDraft.currentState, eol)
  }

  if (!sameRelations(prev.relations, nextDraft.relations)) {
    nextHeader = updateFrontmatterRelations(nextHeader, nextDraft.relations, eol)
  }

  if (nextDraft.timeline !== undefined && !sameTimelineEvents(prev.timeline, nextDraft.timeline)) {
    nextHeader = updateFrontmatterTimeline(nextHeader, nextDraft.timeline, eol)
  }

  const variantsModeChanged = !prevDoc.variantsInFrontmatter && prev.useHeadingVariants !== nextDraft.useHeadingVariants
  const variantsEdited =
    !prevDoc.variantsInFrontmatter &&
    nextDraft.useHeadingVariants &&
    (variantsModeChanged ||
      prev.variantIntro.trim() !== nextDraft.variantIntro.trim() ||
      !sameVariants(prev.variants, nextDraft.variants))
  const plainBodyEdited =
    (!nextDraft.useHeadingVariants || prevDoc.variantsInFrontmatter) &&
    (variantsModeChanged ||
      prev.body.replace(/\r\n?/g, '\n') !== nextDraft.body.replace(/\r\n?/g, '\n'))

  let nextBody = rawBody
  if (variantsEdited || plainBodyEdited) {
    const leadingNewlines = rawBody.match(/^(?:\r?\n)*/)?.[0] ?? ''
    const trailingEol = rawBody.endsWith('\r\n') ? '\r\n' : rawBody.endsWith('\n') ? '\n' : ''
    const coreText = variantsEdited
      ? serializeHeadingVariants(nextDraft.variantIntro, nextDraft.variants, eol)
      : nextDraft.body.replace(/\r\n?/g, '\n').replace(/\n/g, eol)
    nextBody = coreText ? `${leadingNewlines}${coreText}${trailingEol}` : leadingNewlines
  }

  if (nextHeader === origHeader && nextBody === rawBody) {
    return rawText
  }

  const bomPrefix = hadBomWithoutHeader ? '\uFEFF' : ''
  const separator =
    nextHeader && !nextHeader.endsWith('\n') && nextBody && !/^\r?\n/.test(nextBody) ? eol : ''
  return `${bomPrefix}${nextHeader}${separator}${nextBody}`
}
