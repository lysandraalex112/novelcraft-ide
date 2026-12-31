import { isAlias, isMap, isPair, isScalar, isSeq, parseDocument, type Node as YamlNode } from 'yaml'
import type {
  ForeshadowingItem,
  ForeshadowingLedgerDocument,
  ForeshadowingStatus,
} from './types'

const UNSAFE_LEDGER_MSG = '当前伏笔台账格式复杂，请切换到源码修改。'
const KNOWN_ITEM_KEYS = new Set([
  'id',
  'title',
  'keyword',
  'description',
  'status',
  'plantedChapter',
  'progressChapters',
  'expectedResolveChapter',
  'resolvedChapter',
  'branch',
])

function unsafeLedger(): Error {
  return new Error(UNSAFE_LEDGER_MSG)
}

function hasUnsafeYaml(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false
  if (isAlias(node)) return true
  const n = node as { anchor?: unknown; tag?: unknown }
  if (n.anchor || n.tag) return true
  if (isMap(node)) {
    for (const item of node.items) {
      if (hasUnsafeYaml(item.key) || hasUnsafeYaml(item.value)) return true
    }
  } else if (isSeq(node)) {
    for (const item of node.items) {
      if (hasUnsafeYaml(item)) return true
    }
  }
  return false
}

function lineStart(text: string, pos: number): number {
  let i = Math.max(0, Math.min(pos, text.length))
  while (i > 0 && text[i - 1] !== '\n') i--
  return i
}

function lineEndWithEol(text: string, pos: number): number {
  let i = Math.max(0, Math.min(pos, text.length))
  while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i++
  if (i < text.length && text[i] === '\r') i++
  if (i < text.length && text[i] === '\n') i++
  return i
}

function formatYamlValue(value: string): string {
  if (value === '') return '""'
  if (
    /^\s|\s$|[\r\n\t"'`\\]|:\s|\s#|^[+-]?(?:\d+\.?\d*|\.\d+)$|^(?:true|false|null|~|yes|no|on|off)$/i.test(
      value,
    ) ||
    /^[-?:,[\]{}#&*!|>%@]|[\[\]{},]/.test(value)
  ) {
    return JSON.stringify(value)
  }
  return value
}

function normalizeStatus(raw: unknown): ForeshadowingStatus {
  if (raw === 'resolved') return 'resolved'
  if (raw === 'dropped' || raw === 'abandoned') return 'dropped'
  return 'open'
}

function slugId(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_-]+/gu, '')
    .toLowerCase()
}

function normalizeStringList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const cleaned = raw
    .filter((v): v is string => typeof v === 'string')
    .map((s) => s.trim())
    .filter(Boolean)
  return cleaned.length > 0 ? cleaned : undefined
}

function normalizeItem(raw: Partial<ForeshadowingItem>, fallbackIndex: number): ForeshadowingItem {
  const title = (raw.title ?? '').trim()
  const id = (raw.id ?? '').trim() || slugId(title) || `fs-${String(fallbackIndex + 1).padStart(3, '0')}`
  return {
    id,
    title,
    keyword: (raw.keyword ?? '').trim(),
    description: (raw.description ?? '').trim(),
    status: normalizeStatus(raw.status),
    plantedChapter: (raw.plantedChapter ?? '').trim(),
    progressChapters: normalizeStringList(raw.progressChapters),
    expectedResolveChapter: (raw.expectedResolveChapter ?? '').trim(),
    resolvedChapter: (raw.resolvedChapter ?? '').trim() || undefined,
    branch: (raw.branch ?? '').trim() || undefined,
  }
}

function sameItem(a: ForeshadowingItem, b: ForeshadowingItem): boolean {
  const ap = a.progressChapters ?? []
  const bp = b.progressChapters ?? []
  return (
    a.id === b.id &&
    a.title === b.title &&
    a.keyword === b.keyword &&
    a.description === b.description &&
    a.status === b.status &&
    a.plantedChapter === b.plantedChapter &&
    ap.length === bp.length &&
    ap.every((v, i) => v === bp[i]) &&
    a.expectedResolveChapter === b.expectedResolveChapter &&
    (a.resolvedChapter ?? '') === (b.resolvedChapter ?? '') &&
    (a.branch ?? '') === (b.branch ?? '')
  )
}

function hasYamlComments(text: string): boolean {
  for (const line of text.split(/\r?\n/)) {
    let quote: '"' | "'" | null = null
    let esc = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (esc) {
        esc = false
        continue
      }
      if (quote === '"' && ch === '\\') {
        esc = true
        continue
      }
      if (quote) {
        if (ch === quote) quote = null
        continue
      }
      if (ch === '"' || ch === "'") {
        quote = ch
        continue
      }
      if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return true
    }
  }
  return false
}

export function parseForeshadowingLedger(
  rawText: string,
  sourcePath?: string,
): ForeshadowingLedgerDocument {
  const eol: '\n' | '\r\n' = rawText.includes('\r\n') ? '\r\n' : '\n'
  const clean = rawText.replace(/^\uFEFF/, '')
  const hasComments = hasYamlComments(clean)
  if (!clean.trim()) {
    return {
      items: [],
      sourcePath,
      eol,
      hasComments,
      hasComplexYaml: false,
      unknownItemKeys: [],
    }
  }

  const doc = parseDocument(clean)
  const root = doc.contents
  let hasComplexYaml =
    doc.errors.length > 0 ||
    doc.warnings.length > 0 ||
    (root !== null && (!isMap(root) || root.flow)) ||
    hasUnsafeYaml(root)

  const items: ForeshadowingItem[] = []
  const unknownKeysSet = new Set<string>()

  if (isMap(root)) {
    const itemsNode = root.get('items', true)
    if (itemsNode !== undefined && itemsNode !== null) {
      if (!isSeq(itemsNode)) {
        hasComplexYaml = true
      } else {
        itemsNode.items.forEach((entry, idx) => {
          if (!isMap(entry) || entry.flow) {
            hasComplexYaml = true
            return
          }
          const rec: Record<string, unknown> = {}
          for (const pair of entry.items) {
            if (!isPair(pair) || !isScalar(pair.key)) continue
            const k = String(pair.key.value)
            if (!KNOWN_ITEM_KEYS.has(k)) unknownKeysSet.add(k)
            if (isScalar(pair.value)) {
              rec[k] = pair.value.value
            } else if (k === 'progressChapters' && isSeq(pair.value)) {
              rec[k] = pair.value.items
                .map((n) => (isScalar(n) && n.value !== null ? String(n.value) : ''))
                .filter(Boolean)
            }
          }
          const title = typeof rec.title === 'string' ? rec.title : ''
          if (!title.trim() && typeof rec.id !== 'string') return
          items.push(
            normalizeItem(
              {
                id: typeof rec.id === 'string' ? rec.id : undefined,
                title,
                keyword: typeof rec.keyword === 'string' ? rec.keyword : '',
                description: typeof rec.description === 'string' ? rec.description : '',
                status: normalizeStatus(rec.status),
                plantedChapter: typeof rec.plantedChapter === 'string' ? rec.plantedChapter : '',
                progressChapters: normalizeStringList(rec.progressChapters),
                expectedResolveChapter:
                  typeof rec.expectedResolveChapter === 'string' ? rec.expectedResolveChapter : '',
                resolvedChapter: typeof rec.resolvedChapter === 'string' ? rec.resolvedChapter : undefined,
                branch: typeof rec.branch === 'string' ? rec.branch : undefined,
              },
              idx,
            ),
          )
        })
      }
    }
  }

  return {
    items,
    sourcePath,
    eol,
    hasComments,
    hasComplexYaml,
    unknownItemKeys: [...unknownKeysSet],
  }
}

function serializeLedgerItem(
  item: ForeshadowingItem,
  dashIndent: string,
  eol: '\n' | '\r\n',
): string {
  const fieldIndent = dashIndent + '  '
  const lines: string[] = [
    `${dashIndent}- id: ${formatYamlValue(item.id)}`,
    `${fieldIndent}title: ${formatYamlValue(item.title)}`,
  ]
  if (item.keyword) lines.push(`${fieldIndent}keyword: ${formatYamlValue(item.keyword)}`)
  if (item.description) lines.push(`${fieldIndent}description: ${formatYamlValue(item.description)}`)
  lines.push(`${fieldIndent}status: ${formatYamlValue(item.status)}`)
  if (item.plantedChapter) lines.push(`${fieldIndent}plantedChapter: ${formatYamlValue(item.plantedChapter)}`)
  if (item.progressChapters?.length) {
    lines.push(
      `${fieldIndent}progressChapters: [${item.progressChapters.map((c) => formatYamlValue(c)).join(', ')}]`,
    )
  }
  if (item.expectedResolveChapter) {
    lines.push(`${fieldIndent}expectedResolveChapter: ${formatYamlValue(item.expectedResolveChapter)}`)
  }
  if (item.resolvedChapter) {
    lines.push(`${fieldIndent}resolvedChapter: ${formatYamlValue(item.resolvedChapter)}`)
  }
  if (item.branch) {
    lines.push(`${fieldIndent}branch: ${formatYamlValue(item.branch)}`)
  }
  return lines.join(eol) + eol
}

function pairRangeInText(text: string, keyNode: YamlNode, valNode: unknown): [number, number] {
  if (!keyNode.range) throw unsafeLedger()
  const start = lineStart(text, keyNode.range[0])
  if (valNode && typeof valNode === 'object' && 'range' in valNode && Array.isArray((valNode as YamlNode).range)) {
    const r = (valNode as YamlNode).range!
    const isBlockColl = (isSeq(valNode) || isMap(valNode)) && !valNode.flow
    if (isBlockColl && text.slice(r[0], r[1]).endsWith('\n')) return [start, r[1]]
    return [start, lineEndWithEol(text, r[1])]
  }
  return [start, lineEndWithEol(text, keyNode.range[1])]
}

function patchSingleItemMap(
  text: string,
  mapNode: ReturnType<typeof parseDocument>['contents'],
  prev: ForeshadowingItem,
  next: ForeshadowingItem,
  eol: '\n' | '\r\n',
): Array<{ start: number; end: number; text: string }> {
  if (!isMap(mapNode) || !mapNode.range) throw unsafeLedger()
  const firstKey = mapNode.items[0]?.key
  if (!isScalar(firstKey) || !firstKey.range) throw unsafeLedger()
  const fieldCol = firstKey.range[0] - lineStart(text, firstKey.range[0])
  const fieldIndent = ' '.repeat(Math.max(2, fieldCol))

  const formatProgress = (list?: string[]) =>
    list && list.length > 0 ? `[${list.map((c) => formatYamlValue(c)).join(', ')}]` : undefined

  const desired: Record<string, string | undefined> = {
    id: next.id,
    title: next.title,
    keyword: next.keyword || undefined,
    description: next.description || undefined,
    status: next.status,
    plantedChapter: next.plantedChapter || undefined,
    progressChapters: formatProgress(next.progressChapters),
    expectedResolveChapter: next.expectedResolveChapter || undefined,
    resolvedChapter: next.resolvedChapter || undefined,
    branch: next.branch || undefined,
  }
  const previous: Record<string, string | undefined> = {
    id: prev.id,
    title: prev.title,
    keyword: prev.keyword || undefined,
    description: prev.description || undefined,
    status: prev.status,
    plantedChapter: prev.plantedChapter || undefined,
    progressChapters: formatProgress(prev.progressChapters),
    expectedResolveChapter: prev.expectedResolveChapter || undefined,
    resolvedChapter: prev.resolvedChapter || undefined,
    branch: prev.branch || undefined,
  }

  const patches: Array<{ start: number; end: number; text: string }> = []
  const presentKeys = new Set<string>()

  for (const pair of mapNode.items) {
    if (!isPair(pair) || !isScalar(pair.key) || !pair.key.range) continue
    const k = String(pair.key.value)
    presentKeys.add(k)
    if (!KNOWN_ITEM_KEYS.has(k)) continue
    if (desired[k] === previous[k]) continue

    const val = desired[k]
    if (val === undefined) {
      // Never delete the first line containing `- ` marker; blank it out only if not first key
      const isDashLine = text.slice(lineStart(text, pair.key.range[0]), pair.key.range[0]).includes('-')
      if (isDashLine) {
        if (isScalar(pair.value) && pair.value.range) {
          patches.push({ start: pair.value.range[0], end: pair.value.range[1], text: '""' })
        }
      } else {
        const [ds, de] = pairRangeInText(text, pair.key, pair.value)
        patches.push({ start: ds, end: de, text: '' })
      }
      continue
    }

    const formatted = k === 'progressChapters' ? val : formatYamlValue(val)
    if (k === 'progressChapters') {
      const [ps, pe] = pairRangeInText(text, pair.key, pair.value)
      const headLineEnd = lineEndWithEol(text, pair.key.range[1])
      const headLine = text.slice(ps, headLineEnd)
      const comment = headLine.match(/[ \t]+#[^\r\n]*/)?.[0] ?? ''
      patches.push({
        start: ps,
        end: pe,
        text: `${fieldIndent}progressChapters: ${formatted}${comment}${eol}`,
      })
      continue
    }
    if (isScalar(pair.value) && pair.value.range) {
      const [vs, ve] = pair.value.range
      const old = text.slice(vs, ve)
      const block = pair.value.type === 'BLOCK_LITERAL' || pair.value.type === 'BLOCK_FOLDED'
      const comment = block ? old.split(/\r?\n/, 1)[0].match(/[ \t]+#.*$/)?.[0] ?? '' : ''
      const ending = old.match(/\r?\n$/)?.[0] ?? ''
      const before = text.slice(0, vs)
      const after = text.slice(ve)
      patches.push({
        start: vs,
        end: ve,
        text: (before.endsWith(':') ? ' ' : '') + formatted + comment + ending + (after.startsWith('#') ? ' ' : ''),
      })
    } else {
      const colonPos = text.indexOf(':', pair.key.range[1])
      if (colonPos < 0) throw unsafeLedger()
      const endOfLine = lineEndWithEol(text, colonPos)
      const tailRaw = text.slice(colonPos + 1, endOfLine)
      const comment = tailRaw.match(/[ \t]+#[^\r\n]*/)?.[0] ?? ''
      const lineEol = tailRaw.match(/\r?\n$/)?.[0] ?? eol
      patches.push({
        start: colonPos + 1,
        end: endOfLine,
        text: ' ' + formatted + comment + lineEol,
      })
    }
  }

  // Append newly added optional fields at the end of this item map
  const addedLines: string[] = []
  for (const k of [
    'id',
    'title',
    'keyword',
    'description',
    'status',
    'plantedChapter',
    'progressChapters',
    'expectedResolveChapter',
    'resolvedChapter',
    'branch',
  ]) {
    if (!presentKeys.has(k) && desired[k]) {
      const valText = k === 'progressChapters' ? desired[k]! : formatYamlValue(desired[k]!)
      addedLines.push(`${fieldIndent}${k}: ${valText}${eol}`)
    }
  }
  if (addedLines.length > 0) {
    const mapSlice = text.slice(mapNode.range[0], mapNode.range[1])
    const insertPos = mapSlice.endsWith('\n') ? mapNode.range[1] : lineEndWithEol(text, mapNode.range[1])
    const leadEol = insertPos > 0 && text[insertPos - 1] !== '\n' ? eol : ''
    patches.push({ start: insertPos, end: insertPos, text: leadEol + addedLines.join('') })
  }

  return patches
}

/**
 * Losslessly updates `plots/foreshadowing.yaml`:
 * - Byte-for-byte identical when no item changed.
 * - Preserves BOM, CRLF/LF, file comments, per-item inline comments, and unknown item keys.
 * - Refuses complex YAML (anchors/aliases/flow root/duplicate keys) with clear Chinese message.
 */
export function patchForeshadowingLedger(
  rawText: string,
  nextItemsRaw: ForeshadowingItem[],
  sourcePath?: string,
): string {
  const prevDoc = parseForeshadowingLedger(rawText, sourcePath)
  const eol = prevDoc.eol
  const normalizedNext = nextItemsRaw
    .map((item, idx) => normalizeItem(item, idx))
    .filter((item) => item.title.length > 0)

  if (
    prevDoc.items.length === normalizedNext.length &&
    prevDoc.items.every((it, idx) => sameItem(it, normalizedNext[idx]))
  ) {
    return rawText
  }

  if (prevDoc.hasComplexYaml) throw unsafeLedger()

  const hasBom = rawText.startsWith('\uFEFF')
  const body = hasBom ? rawText.slice(1) : rawText

  if (!body.trim()) {
    const serialized =
      normalizedNext.length === 0
        ? `items: []${eol}`
        : `items:${eol}${normalizedNext.map((it) => serializeLedgerItem(it, '  ', eol)).join('')}`
    return (hasBom ? '\uFEFF' : '') + serialized
  }

  const doc = parseDocument(body)
  const root = doc.contents
  if (doc.errors.length || doc.warnings.length || !isMap(root) || root.flow || hasUnsafeYaml(root)) {
    throw unsafeLedger()
  }

  const itemsPair = root.items.find((p) => isPair(p) && isScalar(p.key) && String(p.key.value) === 'items')
  let nextBody = body

  if (!itemsPair || !isScalar(itemsPair.key) || !itemsPair.key.range) {
    const sep = body.endsWith('\n') ? '' : eol
    const block =
      normalizedNext.length === 0
        ? `items: []${eol}`
        : `items:${eol}${normalizedNext.map((it) => serializeLedgerItem(it, '  ', eol)).join('')}`
    nextBody = body + sep + block
  } else {
    const seq = itemsPair.value
    if (!seq || (isScalar(seq) && (seq.value === null || seq.value === '')) || (isSeq(seq) && seq.flow)) {
      if (normalizedNext.length === 0) {
        const keyLineStart = lineStart(body, itemsPair.key.range[0])
        const end =
          seq && 'range' in seq && Array.isArray((seq as YamlNode).range)
            ? lineEndWithEol(body, (seq as YamlNode).range![1])
            : lineEndWithEol(body, itemsPair.key.range[1])
        const keyLine = body.slice(keyLineStart, end)
        const comment = keyLine.match(/[ \t]+#[^\r\n]*/)?.[0] ?? ''
        nextBody = body.slice(0, keyLineStart) + `items: []${comment}${eol}` + body.slice(end)
      } else {
        const keyLineStart = lineStart(body, itemsPair.key.range[0])
        const end =
          seq && 'range' in seq && Array.isArray((seq as YamlNode).range)
            ? lineEndWithEol(body, (seq as YamlNode).range![1])
            : lineEndWithEol(body, itemsPair.key.range[1])
        const keyLine = body.slice(keyLineStart, end)
        const comment = keyLine.match(/[ \t]+#[^\r\n]*/)?.[0] ?? ''
        const block = normalizedNext.map((it) => serializeLedgerItem(it, '  ', eol)).join('')
        nextBody = body.slice(0, keyLineStart) + `items:${comment}${eol}` + block + body.slice(end)
      }
    } else if (isSeq(seq) && seq.range) {
      // Match existing sequence nodes by ID (or index if ID edited on same slot)
      const seqNodes = seq.items
      if (seqNodes.length !== prevDoc.items.length) throw unsafeLedger()

      if (normalizedNext.length === 0) {
        const keyLineStart = lineStart(body, itemsPair.key.range[0])
        const keyLineEnd = lineEndWithEol(body, itemsPair.key.range[1])
        const keyLine = body.slice(keyLineStart, keyLineEnd)
        const comment = keyLine.match(/[ \t]+#[^\r\n]*/)?.[0] ?? ''
        const seqSlice = body.slice(seq.range[0], seq.range[1])
        const seqEnd = seqSlice.endsWith('\n') ? seq.range[1] : lineEndWithEol(body, seq.range[1])
        nextBody = body.slice(0, keyLineStart) + `items: []${comment}${eol}` + body.slice(seqEnd)
      } else {
        const firstDashPos = seqNodes[0] && isMap(seqNodes[0]) && seqNodes[0].range ? lineStart(body, seqNodes[0].range[0]) : 0
        const firstLine = body.slice(firstDashPos, lineEndWithEol(body, firstDashPos))
        const dashIndent = firstLine.match(/^([ \t]*)-/)?.[1] ?? '  '

        // Check if ordering of surviving items was preserved; if reordered, fail-safe or apply cleanly
        const prevIndexById = new Map<string, number>()
        prevDoc.items.forEach((it, i) => {
          if (!prevIndexById.has(it.id)) prevIndexById.set(it.id, i)
        })

        const matchedPrevIdx = new Set<number>()
        const nextToPrev = new Map<number, number>()
        normalizedNext.forEach((item, nextIdx) => {
          const prevIdx = prevIndexById.get(item.id)
          if (prevIdx !== undefined && !matchedPrevIdx.has(prevIdx)) {
            matchedPrevIdx.add(prevIdx)
            nextToPrev.set(nextIdx, prevIdx)
          }
        })

        const patches: Array<{ start: number; end: number; text: string }> = []

        // Update or delete existing items in-place
        for (let prevIdx = 0; prevIdx < seqNodes.length; prevIdx++) {
          const node = seqNodes[prevIdx]
          if (!isMap(node) || !node.range) throw unsafeLedger()
          const matchedNextEntry = [...nextToPrev.entries()].find(([, p]) => p === prevIdx)
          if (!matchedNextEntry) {
            const delStart = lineStart(body, node.range[0])
            const nodeSlice = body.slice(node.range[0], node.range[1])
            const delEnd = nodeSlice.endsWith('\n') ? node.range[1] : lineEndWithEol(body, node.range[1])
            patches.push({ start: delStart, end: delEnd, text: '' })
          } else {
            const nextItem = normalizedNext[matchedNextEntry[0]]
            const prevItem = prevDoc.items[prevIdx]
            if (!sameItem(prevItem, nextItem)) {
              patches.push(...patchSingleItemMap(body, node, prevItem, nextItem, eol))
            }
          }
        }

        // Append newly created items at the end of `items:`
        const addedItems = normalizedNext.filter((_, nextIdx) => !nextToPrev.has(nextIdx))
        if (addedItems.length > 0) {
          const seqSlice = body.slice(seq.range[0], seq.range[1])
          const insertPos = seqSlice.endsWith('\n') ? seq.range[1] : lineEndWithEol(body, seq.range[1])
          const leadEol = insertPos > 0 && body[insertPos - 1] !== '\n' ? eol : ''
          patches.push({
            start: insertPos,
            end: insertPos,
            text: leadEol + addedItems.map((it) => serializeLedgerItem(it, dashIndent, eol)).join(''),
          })
        }

        patches.sort((a, b) => b.start - a.start)
        for (const p of patches) {
          nextBody = nextBody.slice(0, p.start) + p.text + nextBody.slice(p.end)
        }
      }
    } else {
      throw unsafeLedger()
    }
  }

  const verify = parseForeshadowingLedger((hasBom ? '\uFEFF' : '') + nextBody, sourcePath)
  if (verify.hasComplexYaml || verify.items.length !== normalizedNext.length) {
    throw unsafeLedger()
  }
  return (hasBom ? '\uFEFF' : '') + nextBody
}

export function appendForeshadowingItem(
  rawText: string,
  draft: Omit<ForeshadowingItem, 'id'> & { id?: string },
  sourcePath?: string,
): { text: string; item: ForeshadowingItem } {
  const existing = parseForeshadowingLedger(rawText, sourcePath)
  const usedIds = new Set(existing.items.map((it) => it.id.toLowerCase()))
  let id = draft.id?.trim() ?? ''
  if (!id || usedIds.has(id.toLowerCase())) {
    let seq = existing.items.length + 1
    while (usedIds.has(`fs-${String(seq).padStart(3, '0')}`)) seq++
    id = `fs-${String(seq).padStart(3, '0')}`
  }
  const item = normalizeItem({ ...draft, id }, existing.items.length)
  const text = patchForeshadowingLedger(rawText, [...existing.items, item], sourcePath)
  return { text, item }
}
