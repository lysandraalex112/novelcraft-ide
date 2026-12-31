import { isAlias, isMap, isPair, isScalar, isSeq, parseDocument, type Node as YamlNode } from 'yaml'
import { isRecord, type EntityTimelineEvent, type EntryRelation } from './types'

type Line = { indent: number; raw: string; text: string }

function stripComment(value: string): string {
  let quote: '"' | "'" | null = null
  let escaped = false
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (quote === '"' && ch === '\\') {
      escaped = true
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
    if (ch === '#' && (i === 0 || /\s/.test(value[i - 1]))) {
      return value.slice(0, i).trimEnd()
    }
  }
  return value.trimEnd()
}

function splitFlow(inner: string): string[] {
  const parts: string[] = []
  let quote: '"' | "'" | null = null
  let escaped = false
  let depth = 0
  let start = 0
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (quote === '"' && ch === '\\') {
      escaped = true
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
    if (ch === '[' || ch === '{') depth++
    else if (ch === ']' || ch === '}') depth = Math.max(0, depth - 1)
    else if (ch === ',' && depth === 0) {
      parts.push(inner.slice(start, i).trim())
      start = i + 1
    }
  }
  const tail = inner.slice(start).trim()
  if (tail) parts.push(tail)
  return parts
}

function findKeyColon(text: string): number {
  let quote: '"' | "'" | null = null
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (quote === '"' && ch === '\\') {
      escaped = true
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
    if (ch === ':' && (i + 1 === text.length || /\s/.test(text[i + 1]))) return i
  }
  return -1
}

function unquote(raw: string): string {
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    try {
      return JSON.parse(raw) as string
    } catch {
      return raw.slice(1, -1)
    }
  }
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2) {
    return raw.slice(1, -1).replace(/''/g, "'")
  }
  return raw
}

function parseScalar(input: string): unknown {
  const s = stripComment(input).trim()
  if (s === '' || s === 'null' || s === '~') return null
  if (s === 'true') return true
  if (s === 'false') return false
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return unquote(s)
  }
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim()
    return inner ? splitFlow(inner).map((item) => parseScalar(item)) : []
  }
  if (s.startsWith('{') && s.endsWith('}')) {
    const inner = s.slice(1, -1).trim()
    const obj: Record<string, unknown> = {}
    if (!inner) return obj
    for (const part of splitFlow(inner)) {
      const idx = findKeyColon(part)
      if (idx > 0) {
        const k = unquote(part.slice(0, idx).trim())
        obj[k] = parseScalar(part.slice(idx + 1))
      }
    }
    return obj
  }
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) {
    const n = Number(s)
    if (Number.isFinite(n)) return n
  }
  return s
}

function parseBlockScalar(lines: Line[], start: number, parentIndent: number, folded: boolean): [string, number] {
  const collected: { indent: number; raw: string }[] = []
  let i = start
  let baseIndent = -1
  while (i < lines.length) {
    const line = lines[i]
    if (line.text === '') {
      collected.push({ indent: 0, raw: '' })
      i++
      continue
    }
    if (line.indent <= parentIndent) break
    if (baseIndent < 0) baseIndent = line.indent
    collected.push({ indent: line.indent, raw: line.raw.slice(Math.min(baseIndent, line.indent)) })
    i++
  }
  while (collected.length && collected[collected.length - 1].raw === '') collected.pop()
  if (!folded) return [collected.map((c) => c.raw).join('\n'), i]
  let out = ''
  for (let k = 0; k < collected.length; k++) {
    const cur = collected[k].raw
    if (cur === '') out += '\n'
    else if (k === 0 || collected[k - 1].raw === '') out += cur
    else out += ' ' + cur
  }
  return [out, i]
}

function parseNode(lines: Line[], index: number, minIndent: number): [unknown, number] {
  let i = index
  while (i < lines.length && (lines[i].text === '' || lines[i].text.startsWith('#'))) i++
  if (i >= lines.length || lines[i].indent < minIndent) return [null, i]
  const baseIndent = lines[i].indent
  if (lines[i].text === '-' || lines[i].text.startsWith('- ')) {
    return parseSequence(lines, i, baseIndent)
  }
  return parseMapping(lines, i, baseIndent)
}

function parseSequence(lines: Line[], index: number, seqIndent: number): [unknown[], number] {
  const arr: unknown[] = []
  let i = index
  while (i < lines.length) {
    while (i < lines.length && (lines[i].text === '' || lines[i].text.startsWith('#'))) i++
    if (i >= lines.length || lines[i].indent < seqIndent) break
    if (lines[i].indent !== seqIndent || !(lines[i].text === '-' || lines[i].text.startsWith('- '))) break
    const rest = lines[i].text.slice(1).trimStart()
    const itemIndent = lines[i].indent + 2
    i++
    if (!rest || rest.startsWith('#')) {
      const [child, next] = parseNode(lines, i, seqIndent + 1)
      arr.push(child)
      i = next
      continue
    }
    const colon = findKeyColon(rest)
    if (colon > 0 && !rest.startsWith('"') && !rest.startsWith("'") && !rest.startsWith('{') && !rest.startsWith('[')) {
      const synthetic: Line = {
        indent: itemIndent,
        raw: ' '.repeat(itemIndent) + rest,
        text: rest,
      }
      const subLines: Line[] = [synthetic]
      while (i < lines.length) {
        if (lines[i].text !== '' && !lines[i].text.startsWith('#') && lines[i].indent < itemIndent) break
        subLines.push(lines[i])
        i++
      }
      const [obj] = parseMapping(subLines, 0, itemIndent)
      arr.push(obj)
      continue
    }
    if (rest === '|' || rest === '|-') {
      const [text, next] = parseBlockScalar(lines, i, seqIndent, false)
      arr.push(text)
      i = next
      continue
    }
    if (rest === '>' || rest === '>-') {
      const [text, next] = parseBlockScalar(lines, i, seqIndent, true)
      arr.push(text)
      i = next
      continue
    }
    arr.push(parseScalar(rest))
  }
  return [arr, i]
}

function parseMapping(lines: Line[], index: number, mapIndent: number): [Record<string, unknown>, number] {
  const obj: Record<string, unknown> = {}
  let i = index
  while (i < lines.length) {
    while (i < lines.length && (lines[i].text === '' || lines[i].text.startsWith('#'))) i++
    if (i >= lines.length || lines[i].indent < mapIndent) break
    if (lines[i].indent !== mapIndent) break
    const text = lines[i].text
    if (text === '-' || text.startsWith('- ')) break
    const colon = findKeyColon(text)
    if (colon <= 0) {
      i++
      continue
    }
    const key = unquote(text.slice(0, colon).trim())
    const rest = text.slice(colon + 1).trimStart()
    i++
    if (rest === '|' || rest === '|-') {
      const [block, next] = parseBlockScalar(lines, i, mapIndent, false)
      obj[key] = block
      i = next
      continue
    }
    if (rest === '>' || rest === '>-') {
      const [block, next] = parseBlockScalar(lines, i, mapIndent, true)
      obj[key] = block
      i = next
      continue
    }
    const cleanRest = stripComment(rest).trim()
    if (cleanRest === '') {
      let peek = i
      while (peek < lines.length && (lines[peek].text === '' || lines[peek].text.startsWith('#'))) peek++
      if (
        peek < lines.length &&
        (lines[peek].indent > mapIndent ||
          (lines[peek].indent === mapIndent &&
            (lines[peek].text === '-' || lines[peek].text.startsWith('- '))))
      ) {
        const [child, next] = parseNode(lines, peek, lines[peek].indent)
        obj[key] = child
        i = next
      } else {
        obj[key] = null
      }
      continue
    }
    obj[key] = parseScalar(cleanRest)
  }
  return [obj, i]
}

export function parseYaml(input: string): unknown {
  const normalized = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const rawLines = normalized.split('\n')
  const lines: Line[] = []
  for (const raw of rawLines) {
    const trimmed = raw.trim()
    if (trimmed === '---' || trimmed === '...') continue
    const indent = raw.length - raw.trimStart().length
    lines.push({ indent, raw, text: trimmed })
  }
  const [value] = parseNode(lines, 0, 0)
  return value
}

export function parseYamlMap(input: string): Record<string, unknown> {
  try {
    const parsed = parseYaml(input)
    return isRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

const UNSAFE_FRONTMATTER_MSG = '当前页首格式复杂，请切换到源码修改。'

function unsafeFrontmatter(): Error {
  return new Error(UNSAFE_FRONTMATTER_MSG)
}

function hasUnsafeYamlFeatures(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false
  if (isAlias(node)) return true
  const maybeNode = node as { anchor?: unknown; tag?: unknown }
  if (maybeNode.anchor || maybeNode.tag) return true
  if (isMap(node)) {
    for (const item of node.items) {
      if (hasUnsafeYamlFeatures(item.key) || hasUnsafeYamlFeatures(item.value)) return true
    }
  } else if (isSeq(node)) {
    for (const item of node.items) {
      if (hasUnsafeYamlFeatures(item)) return true
    }
  }
  return false
}

function splitHeaderParts(rawHeader: string, eol: '\n' | '\r\n') {
  if (!rawHeader) {
    return { prefix: `---${eol}`, body: '', suffix: `---${eol}` }
  }
  const prefix = rawHeader.match(/^\uFEFF?---[ \t]*\r?\n/)?.[0]
  const suffix = prefix ? rawHeader.slice(prefix.length).match(/(?:---|\.\.\.)[ \t]*(?:\r?\n)?$/) : null
  if (!prefix || !suffix) throw unsafeFrontmatter()
  const body = rawHeader.slice(prefix.length, -suffix[0].length)
  return { prefix, body, suffix: rawHeader.slice(prefix.length + body.length) }
}

function parseSafeFrontmatterBody(body: string) {
  const doc = parseDocument(body)
  const map = doc.contents
  if (doc.errors.length || doc.warnings.length || (map && (!isMap(map) || map.flow))) {
    throw unsafeFrontmatter()
  }
  return { doc, map: isMap(map) ? map : null }
}

function findMapPair(map: ReturnType<typeof parseSafeFrontmatterBody>['map'], key: string) {
  if (!map) return undefined
  for (const item of map.items) {
    if (isPair(item) && isScalar(item.key) && String(item.key.value) === key) {
      return item
    }
  }
  return undefined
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

function pairDeleteRange(body: string, keyNode: YamlNode, valNode: unknown): [number, number] {
  if (!keyNode.range) throw unsafeFrontmatter()
  const start = lineStart(body, keyNode.range[0])
  if (valNode && typeof valNode === 'object' && 'range' in valNode && Array.isArray((valNode as YamlNode).range)) {
    const range = (valNode as YamlNode).range!
    const isBlockColl = (isSeq(valNode) || isMap(valNode)) && !valNode.flow
    if (isBlockColl) {
      const slice = body.slice(range[0], range[1])
      if (slice.endsWith('\n')) return [start, range[1]]
    }
    return [start, lineEndWithEol(body, range[1])]
  }
  return [start, lineEndWithEol(body, keyNode.range[1])]
}

function formatYamlScalar(value: string): string {
  if (value === '') return '""'
  if (/^\s|\s$|[\r\n\t"'`\\]|:\s|\s#|^[+-]?(?:\d+\.?\d*|\.\d+)$|^(?:true|false|null|~|yes|no|on|off)$/i.test(value)) {
    return JSON.stringify(value)
  }
  if (/^[-?:,[\]{}#&*!|>%@]|[\[\]{},]/.test(value)) {
    return JSON.stringify(value)
  }
  return value
}

export function inspectFrontmatterRaw(rawHeader: string): {
  hasComments: boolean
  hasComplexHeader: boolean
  keys: string[]
} {
  if (!rawHeader) return { hasComments: false, hasComplexHeader: false, keys: [] }
  try {
    const eol: '\n' | '\r\n' = rawHeader.includes('\r\n') ? '\r\n' : '\n'
    const { body } = splitHeaderParts(rawHeader, eol)
    const { map } = parseSafeFrontmatterBody(body)
    const keys: string[] = []
    let hasComplexHeader = false
    if (map) {
      for (const item of map.items) {
        if (isScalar(item.key) && typeof item.key.value === 'string') {
          keys.push(item.key.value)
        }
        if (hasUnsafeYamlFeatures(item.key) || hasUnsafeYamlFeatures(item.value)) {
          hasComplexHeader = true
        }
      }
    }
    const hasComments = body.split(/\r?\n/).some((line) => {
      const trimmed = line.trimStart()
      if (trimmed.startsWith('#')) return true
      return stripComment(line).length < line.trimEnd().length
    })
    return { hasComments, hasComplexHeader, keys }
  } catch {
    return { hasComments: rawHeader.includes('#'), hasComplexHeader: true, keys: [] }
  }
}

/**
 * Minimally updates a single scalar field in raw YAML frontmatter without
 * reordering keys, stripping inline `#` comments, or altering untouched lines.
 */
export function updateFrontmatterScalar(
  rawHeader: string,
  key: string,
  value: string,
  eol: '\n' | '\r\n' = '\n',
): string {
  if (!/^[\w\u3400-\u9fff.-]+$/u.test(key)) throw unsafeFrontmatter()
  const formatted = JSON.stringify(value)
  if (!rawHeader) return ['---', key + ': ' + formatted, '---', ''].join(eol)
  const { prefix, body, suffix } = splitHeaderParts(rawHeader, eol)
  const { doc } = parseSafeFrontmatterBody(body)
  const node = doc.get(key, true)
  let next: string
  if (node === undefined) {
    const sep = body && !body.endsWith('\n') ? eol : ''
    next = body + sep + key + ': ' + formatted + eol
  } else {
    if (!isScalar(node) || !node.range || node.anchor || node.tag) throw unsafeFrontmatter()
    const [start, end] = node.range
    const old = body.slice(start, end)
    const block = node.type === 'BLOCK_LITERAL' || node.type === 'BLOCK_FOLDED'
    const comment = block ? old.split(/\r?\n/, 1)[0].match(/[ \t]+#.*$/)?.[0] ?? '' : ''
    const ending = old.match(/\r?\n$/)?.[0] ?? ''
    const before = body.slice(0, start)
    const after = body.slice(end)
    next = before + (before.endsWith(':') ? ' ' : '') + formatted + comment + ending +
      (after.startsWith('#') ? ' ' : '') + after
  }
  const check = parseDocument(next)
  if (check.errors.length || check.get(key) !== value) throw unsafeFrontmatter()
  return prefix + next + suffix
}

export function updateFrontmatterBoolean(
  rawHeader: string,
  key: string,
  value: boolean,
  eol: '\n' | '\r\n' = '\n',
): string {
  if (!/^[\w\u3400-\u9fff.-]+$/u.test(key)) throw unsafeFrontmatter()
  const formatted = value ? 'true' : 'false'
  if (!rawHeader) return ['---', key + ': ' + formatted, '---', ''].join(eol)
  const { prefix, body, suffix } = splitHeaderParts(rawHeader, eol)
  const { doc } = parseSafeFrontmatterBody(body)
  const node = doc.get(key, true)
  let next: string
  if (node === undefined) {
    const sep = body && !body.endsWith('\n') ? eol : ''
    next = body + sep + key + ': ' + formatted + eol
  } else {
    if (!isScalar(node) || !node.range || node.anchor || node.tag) throw unsafeFrontmatter()
    const [start, end] = node.range
    const old = body.slice(start, end)
    const ending = old.match(/\r?\n$/)?.[0] ?? ''
    const before = body.slice(0, start)
    const after = body.slice(end)
    next = before + (before.endsWith(':') ? ' ' : '') + formatted + ending +
      (after.startsWith('#') ? ' ' : '') + after
  }
  const check = parseDocument(next)
  if (check.errors.length || check.get(key) !== value) throw unsafeFrontmatter()
  return prefix + next + suffix
}

export function removeFrontmatterKey(
  rawHeader: string,
  key: string,
  eol: '\n' | '\r\n' = '\n',
): string {
  if (!rawHeader) return rawHeader
  const { prefix, body, suffix } = splitHeaderParts(rawHeader, eol)
  const { map } = parseSafeFrontmatterBody(body)
  const pair = findMapPair(map, key)
  if (!pair || !isScalar(pair.key)) return rawHeader
  if (hasUnsafeYamlFeatures(pair.key) || hasUnsafeYamlFeatures(pair.value)) throw unsafeFrontmatter()
  const [delStart, delEnd] = pairDeleteRange(body, pair.key, pair.value)
  const next = body.slice(0, delStart) + body.slice(delEnd)
  const check = parseDocument(next)
  if (check.errors.length || check.has(key)) throw unsafeFrontmatter()
  return prefix + next + suffix
}

export function updateFrontmatterStringList(
  rawHeader: string,
  key: string,
  values: string[],
  eol: '\n' | '\r\n' = '\n',
): string {
  if (!/^[\w\u3400-\u9fff.-]+$/u.test(key)) throw unsafeFrontmatter()
  const cleaned = values.map((v) => v.trim()).filter(Boolean)
  const flowText = `[${cleaned.map(formatYamlScalar).join(', ')}]`
  if (!rawHeader) {
    if (cleaned.length === 0) return rawHeader
    return ['---', `${key}: ${flowText}`, '---', ''].join(eol)
  }
  const { prefix, body, suffix } = splitHeaderParts(rawHeader, eol)
  const { map } = parseSafeFrontmatterBody(body)
  const pair = findMapPair(map, key)
  let next: string

  if (!pair) {
    if (cleaned.length === 0) return rawHeader
    const sep = body && !body.endsWith('\n') ? eol : ''
    next = body + sep + `${key}: ${flowText}${eol}`
  } else {
    if (!isScalar(pair.key) || !pair.key.range) throw unsafeFrontmatter()
    if (hasUnsafeYamlFeatures(pair.key) || hasUnsafeYamlFeatures(pair.value)) throw unsafeFrontmatter()
    const val = pair.value
    if (!val || (isScalar(val) && (val.value === null || val.value === ''))) {
      const colonPos = body.indexOf(':', pair.key.range[1])
      if (colonPos < 0) throw unsafeFrontmatter()
      const lineEnd = lineEndWithEol(body, colonPos)
      const tailRaw = body.slice(colonPos + 1, lineEnd)
      const comment = tailRaw.match(/[ \t]+#[^\r\n]*/)?.[0] ?? ''
      const lineEol = tailRaw.match(/\r?\n$/)?.[0] ?? eol
      next = body.slice(0, colonPos + 1) + ' ' + flowText + comment + lineEol + body.slice(lineEnd)
    } else if (isSeq(val) && val.flow && val.range) {
      const [start, end] = val.range
      const before = body.slice(0, start)
      const after = body.slice(end)
      next = before + (before.endsWith(':') ? ' ' : '') + flowText + (after.startsWith('#') ? ' ' : '') + after
    } else if (isSeq(val) && !val.flow && val.range) {
      const keyLineEnd = lineEndWithEol(body, pair.key.range[1])
      const keyLine = body.slice(lineStart(body, pair.key.range[0]), keyLineEnd)
      const seqSlice = body.slice(val.range[0], val.range[1])
      const seqEnd = seqSlice.endsWith('\n') ? val.range[1] : lineEndWithEol(body, val.range[1])
      if (cleaned.length === 0) {
        const colonPos = keyLine.indexOf(':')
        const comment = keyLine.slice(colonPos + 1).match(/[ \t]+#[^\r\n]*/)?.[0] ?? ''
        const lineEol = keyLine.match(/\r?\n$/)?.[0] ?? eol
        next = body.slice(0, lineStart(body, pair.key.range[0]) + colonPos + 1) + ' []' + comment + lineEol + body.slice(seqEnd)
      } else {
        const itemCol = val.range[0] - lineStart(body, val.range[0])
        const indent = ' '.repeat(Math.max(2, itemCol))
        const blockText = cleaned.map((item) => `${indent}- ${formatYamlScalar(item)}${eol}`).join('')
        next = body.slice(0, keyLineEnd) + blockText + body.slice(seqEnd)
      }
    } else {
      throw unsafeFrontmatter()
    }
  }

  const check = parseDocument(next)
  const parsed = check.get(key)
  const arr = isSeq(parsed) ? parsed.toJSON() : parsed
  if (
    check.errors.length ||
    !Array.isArray(arr) ||
    arr.length !== cleaned.length ||
    arr.some((v, i) => String(v) !== cleaned[i])
  ) {
    throw unsafeFrontmatter()
  }
  return prefix + next + suffix
}

export function updateFrontmatterStringMap(
  rawHeader: string,
  key: string,
  entries: Array<{ key: string; value: string }>,
  eol: '\n' | '\r\n' = '\n',
): string {
  if (!/^[\w\u3400-\u9fff.-]+$/u.test(key)) throw unsafeFrontmatter()
  const cleaned = entries
    .map((e) => ({ key: e.key.trim(), value: e.value }))
    .filter((e) => e.key.length > 0)
  for (const row of cleaned) {
    if (!/^[\w\u3400-\u9fff.-]+$/u.test(row.key)) throw unsafeFrontmatter()
  }
  const seenKeys = new Set<string>()
  for (const row of cleaned) {
    if (seenKeys.has(row.key)) throw new Error(`状态属性存在重复键「${row.key}」，请去重后再保存。`)
    seenKeys.add(row.key)
  }

  if (!rawHeader) {
    if (cleaned.length === 0) return rawHeader
    const lines = [
      '---',
      `${key}:`,
      ...cleaned.map((r) => `  ${r.key}: ${formatYamlScalar(r.value)}`),
      '---',
      '',
    ]
    return lines.join(eol)
  }

  const { prefix, body, suffix } = splitHeaderParts(rawHeader, eol)
  const { map } = parseSafeFrontmatterBody(body)
  const pair = findMapPair(map, key)
  let next = body

  if (!pair) {
    if (cleaned.length === 0) return rawHeader
    const sep = body && !body.endsWith('\n') ? eol : ''
    next =
      body +
      sep +
      `${key}:${eol}` +
      cleaned.map((r) => `  ${r.key}: ${formatYamlScalar(r.value)}${eol}`).join('')
  } else {
    if (!isScalar(pair.key) || !pair.key.range) throw unsafeFrontmatter()
    if (hasUnsafeYamlFeatures(pair.key) || hasUnsafeYamlFeatures(pair.value)) throw unsafeFrontmatter()
    const val = pair.value
    if (!val || (isScalar(val) && (val.value === null || val.value === ''))) {
      if (cleaned.length === 0) return removeFrontmatterKey(rawHeader, key, eol)
      const keyLineEnd = lineEndWithEol(body, pair.key.range[1])
      const block = cleaned.map((r) => `  ${r.key}: ${formatYamlScalar(r.value)}${eol}`).join('')
      next = body.slice(0, keyLineEnd) + block + body.slice(keyLineEnd)
    } else if (isMap(val) && !val.flow && val.range) {
      // Surgical in-place sub-key patching to preserve sub-key order and inline comments
      const nextMap = new Map(cleaned.map((r) => [r.key, r.value]))
      const firstSub = val.items.find((it) => isPair(it) && isScalar(it.key) && it.key.range)
      const childIndentCols =
        firstSub && isScalar(firstSub.key) && firstSub.key.range
          ? firstSub.key.range[0] - lineStart(body, firstSub.key.range[0])
          : 2
      const indent = ' '.repeat(Math.max(2, childIndentCols))

      type RangePatch = { start: number; end: number; text: string }
      const patches: RangePatch[] = []
      const handled = new Set<string>()
      let keptNonScalarCount = 0

      for (const item of val.items) {
        if (!isPair(item) || !isScalar(item.key) || !item.key.range) throw unsafeFrontmatter()
        const subKey = String(item.key.value)
        handled.add(subKey)
        if (item.value && !isScalar(item.value)) {
          // Preserve untouched complex sub-keys
          keptNonScalarCount++
          continue
        }
        if (!nextMap.has(subKey)) {
          const [delStart, delEnd] = pairDeleteRange(body, item.key, item.value)
          patches.push({ start: delStart, end: delEnd, text: '' })
        } else {
          const desired = nextMap.get(subKey)!
          const curVal = isScalar(item.value) && item.value.value !== null ? String(item.value.value) : ''
          if (curVal !== desired) {
            const formatted = formatYamlScalar(desired)
            if (isScalar(item.value) && item.value.range) {
              const [vs, ve] = item.value.range
              const old = body.slice(vs, ve)
              const block = item.value.type === 'BLOCK_LITERAL' || item.value.type === 'BLOCK_FOLDED'
              const comment = block ? old.split(/\r?\n/, 1)[0].match(/[ \t]+#.*$/)?.[0] ?? '' : ''
              const ending = old.match(/\r?\n$/)?.[0] ?? ''
              const before = body.slice(0, vs)
              const after = body.slice(ve)
              patches.push({
                start: vs,
                end: ve,
                text: (before.endsWith(':') ? ' ' : '') + formatted + comment + ending + (after.startsWith('#') ? ' ' : ''),
              })
            } else {
              const colonPos = body.indexOf(':', item.key.range[1])
              if (colonPos < 0) throw unsafeFrontmatter()
              const endOfLine = lineEndWithEol(body, colonPos)
              const tailRaw = body.slice(colonPos + 1, endOfLine)
              const comment = tailRaw.match(/[ \t]+#[^\r\n]*/)?.[0] ?? ''
              const lineEol = tailRaw.match(/\r?\n$/)?.[0] ?? eol
              patches.push({
                start: colonPos + 1,
                end: endOfLine,
                text: ' ' + formatted + comment + lineEol,
              })
            }
          }
        }
      }

      const added = cleaned.filter((r) => !handled.has(r.key))
      if (cleaned.length === 0 && keptNonScalarCount === 0) {
        return removeFrontmatterKey(rawHeader, key, eol)
      }

      const mapSlice = body.slice(val.range[0], val.range[1])
      const mapEnd = mapSlice.endsWith('\n') ? val.range[1] : lineEndWithEol(body, val.range[1])
      if (added.length > 0) {
        const needsLeadEol = mapEnd > 0 && body[mapEnd - 1] !== '\n' ? eol : ''
        patches.push({
          start: mapEnd,
          end: mapEnd,
          text: needsLeadEol + added.map((r) => `${indent}${r.key}: ${formatYamlScalar(r.value)}${eol}`).join(''),
        })
      }

      patches.sort((a, b) => b.start - a.start)
      for (const p of patches) {
        next = next.slice(0, p.start) + p.text + next.slice(p.end)
      }
    } else {
      throw unsafeFrontmatter()
    }
  }

  const check = parseDocument(next)
  const parsed = check.get(key)
  if (check.errors.length || (cleaned.length > 0 && !isMap(parsed))) throw unsafeFrontmatter()
  if (isMap(parsed)) {
    const obj = parsed.toJSON() as Record<string, unknown>
    for (const row of cleaned) {
      if (String(obj[row.key] ?? '') !== row.value) throw unsafeFrontmatter()
    }
  }
  return prefix + next + suffix
}

const SHORTHAND_RELATION_KEYS = ['dependsOn', 'supports', 'contradicts', 'refines', 'cites', 'resolves']

export function updateFrontmatterRelations(
  rawHeader: string,
  relations: EntryRelation[],
  eol: '\n' | '\r\n' = '\n',
): string {
  const cleaned = relations
    .map((r) => ({
      kind: r.kind,
      target: r.target.trim(),
      label: r.label?.trim() || undefined,
    }))
    .filter((r) => r.target.length > 0)

  let working = rawHeader
  // Remove shorthand relation keys cleanly so canonical `relations:` is authoritative
  if (working) {
    for (const shortKey of SHORTHAND_RELATION_KEYS) {
      working = removeFrontmatterKey(working, shortKey, eol)
    }
  }

  if (cleaned.length === 0) {
    return removeFrontmatterKey(working, 'relations', eol)
  }

  const formatBlock = (indent: string) =>
    cleaned
      .map((r) => {
        const lines = [
          `${indent}- kind: ${formatYamlScalar(r.kind)}`,
          `${indent}  target: ${formatYamlScalar(r.target)}`,
        ]
        if (r.label) lines.push(`${indent}  label: ${formatYamlScalar(r.label)}`)
        return lines.join(eol) + eol
      })
      .join('')

  if (!working) {
    return ['---', 'relations:', formatBlock('  ').trimEnd(), '---', ''].join(eol)
  }

  const { prefix, body, suffix } = splitHeaderParts(working, eol)
  const { map } = parseSafeFrontmatterBody(body)
  const pair = findMapPair(map, 'relations')
  let next: string

  if (!pair) {
    const sep = body && !body.endsWith('\n') ? eol : ''
    next = body + sep + `relations:${eol}` + formatBlock('  ')
  } else {
    if (!isScalar(pair.key) || !pair.key.range) throw unsafeFrontmatter()
    if (hasUnsafeYamlFeatures(pair.key) || hasUnsafeYamlFeatures(pair.value)) throw unsafeFrontmatter()
    const keyLineEnd = lineEndWithEol(body, pair.key.range[1])
    const val = pair.value
    if (!val || (isScalar(val) && (val.value === null || val.value === ''))) {
      next = body.slice(0, keyLineEnd) + formatBlock('  ') + body.slice(keyLineEnd)
    } else if (isSeq(val) && val.range) {
      const seqSlice = body.slice(val.range[0], val.range[1])
      const seqEnd = val.flow
        ? lineEndWithEol(body, val.range[1])
        : seqSlice.endsWith('\n')
          ? val.range[1]
          : lineEndWithEol(body, val.range[1])
      const itemCol = !val.flow ? val.range[0] - lineStart(body, val.range[0]) : 2
      const indent = ' '.repeat(Math.max(2, itemCol))
      const keyLineStart = lineStart(body, pair.key.range[0])
      const keyLine = body.slice(keyLineStart, keyLineEnd)
      const colonPos = keyLine.indexOf(':')
      const comment = keyLine.slice(colonPos + 1).match(/[ \t]+#[^\r\n]*/)?.[0] ?? ''
      const lineEol = keyLine.match(/\r?\n$/)?.[0] ?? eol
      const headerLine = val.flow
        ? body.slice(keyLineStart, keyLineStart + colonPos + 1) + comment + lineEol
        : keyLine
      next = body.slice(0, keyLineStart) + headerLine + formatBlock(indent) + body.slice(seqEnd)
    } else {
      throw unsafeFrontmatter()
    }
  }

  const check = parseDocument(next)
  const parsed = check.get('relations')
  const json = isSeq(parsed) ? parsed.toJSON() : parsed
  if (check.errors.length || !Array.isArray(json) || json.length !== cleaned.length) {
    throw unsafeFrontmatter()
  }
  return prefix + next + suffix
}

export function updateFrontmatterNumber(
  rawHeader: string,
  key: string,
  value: number,
  eol: '\n' | '\r\n' = '\n',
): string {
  if (!Number.isFinite(value)) throw unsafeFrontmatter()
  const literal = String(value)
  if (!rawHeader) {
    return ['---', `${key}: ${literal}`, '---', ''].join(eol)
  }
  const { prefix, body, suffix } = splitHeaderParts(rawHeader, eol)
  const { map } = parseSafeFrontmatterBody(body)
  const pair = findMapPair(map, key)
  let next: string
  if (!pair) {
    const sep = body && !body.endsWith('\n') ? eol : ''
    next = body + sep + `${key}: ${literal}${eol}`
  } else {
    if (!isScalar(pair.key) || !pair.key.range) throw unsafeFrontmatter()
    if (hasUnsafeYamlFeatures(pair.key) || hasUnsafeYamlFeatures(pair.value)) throw unsafeFrontmatter()
    if (isScalar(pair.value) && pair.value.range) {
      const [vs, ve] = pair.value.range
      const old = body.slice(vs, ve)
      const block = pair.value.type === 'BLOCK_LITERAL' || pair.value.type === 'BLOCK_FOLDED'
      const comment = block ? old.split(/\r?\n/, 1)[0].match(/[ \t]+#.*$/)?.[0] ?? '' : ''
      const ending = old.match(/\r?\n$/)?.[0] ?? ''
      const before = body.slice(0, vs)
      const after = body.slice(ve)
      next =
        before +
        (before.endsWith(':') ? ' ' : '') +
        literal +
        comment +
        ending +
        (after.startsWith('#') ? ' ' : '') +
        after
    } else {
      const colonPos = body.indexOf(':', pair.key.range[1])
      if (colonPos < 0) throw unsafeFrontmatter()
      const endOfLine = lineEndWithEol(body, colonPos)
      const tailRaw = body.slice(colonPos + 1, endOfLine)
      const comment = tailRaw.match(/[ \t]+#[^\r\n]*/)?.[0] ?? ''
      const lineEol = tailRaw.match(/\r?\n$/)?.[0] ?? eol
      next = body.slice(0, colonPos + 1) + ' ' + literal + comment + lineEol + body.slice(endOfLine)
    }
  }
  const check = parseDocument(next)
  if (check.errors.length || check.get(key) !== value) throw unsafeFrontmatter()
  return prefix + next + suffix
}

export function updateFrontmatterTimeline(
  rawHeader: string,
  events: EntityTimelineEvent[],
  eol: '\n' | '\r\n' = '\n',
): string {
  const cleaned = events
    .map((ev, idx) => {
      const fields: Record<string, string> = {}
      if (ev.fields) {
        for (const [k, v] of Object.entries(ev.fields)) {
          const ck = k.trim()
          if (ck) fields[ck] = String(v).trim()
        }
      }
      const knownBy = ev.knownBy?.map((s) => s.trim()).filter(Boolean)
      return {
        id: ev.id.trim() || `ev-${String(idx + 1).padStart(3, '0')}`,
        kind: ev.kind,
        chapter: ev.chapter?.trim() || undefined,
        scene: ev.scene?.trim() || undefined,
        storyTime: typeof ev.storyTime === 'number' && Number.isFinite(ev.storyTime) ? ev.storyTime : undefined,
        storyTimeLabel: ev.storyTimeLabel?.trim() || undefined,
        branch: ev.branch?.trim() || undefined,
        summary: ev.summary.trim(),
        keyword: ev.keyword?.trim() || undefined,
        fields: Object.keys(fields).length > 0 ? fields : undefined,
        knownBy: knownBy && knownBy.length > 0 ? knownBy : undefined,
        sourceLine:
          typeof ev.sourceLine === 'number' && Number.isInteger(ev.sourceLine) && ev.sourceLine >= 0
            ? ev.sourceLine
            : undefined,
        verified: ev.verified === false ? false : undefined,
      }
    })
    .filter((ev) => ev.summary.length > 0 || (ev.fields && Object.keys(ev.fields).length > 0))

  if (cleaned.length === 0) {
    return removeFrontmatterKey(rawHeader, 'timeline', eol)
  }

  const formatBlock = (indent: string) =>
    cleaned
      .map((ev) => {
        const lines: string[] = [
          `${indent}- id: ${formatYamlScalar(ev.id)}`,
          `${indent}  kind: ${formatYamlScalar(ev.kind)}`,
        ]
        if (ev.chapter) lines.push(`${indent}  chapter: ${formatYamlScalar(ev.chapter)}`)
        if (ev.scene) lines.push(`${indent}  scene: ${formatYamlScalar(ev.scene)}`)
        if (ev.storyTime !== undefined) lines.push(`${indent}  storyTime: ${ev.storyTime}`)
        if (ev.storyTimeLabel) lines.push(`${indent}  storyTimeLabel: ${formatYamlScalar(ev.storyTimeLabel)}`)
        if (ev.branch) lines.push(`${indent}  branch: ${formatYamlScalar(ev.branch)}`)
        if (ev.summary) lines.push(`${indent}  summary: ${formatYamlScalar(ev.summary)}`)
        if (ev.keyword) lines.push(`${indent}  keyword: ${formatYamlScalar(ev.keyword)}`)
        if (ev.sourceLine !== undefined) lines.push(`${indent}  sourceLine: ${ev.sourceLine}`)
        if (ev.verified === false) lines.push(`${indent}  verified: false`)
        if (ev.knownBy && ev.knownBy.length > 0) {
          lines.push(`${indent}  knownBy: [${ev.knownBy.map((s) => formatYamlScalar(s)).join(', ')}]`)
        }
        if (ev.fields && Object.keys(ev.fields).length > 0) {
          lines.push(`${indent}  fields:`)
          for (const [k, v] of Object.entries(ev.fields)) {
            lines.push(`${indent}    ${k}: ${formatYamlScalar(v)}`)
          }
        }
        return lines.join(eol) + eol
      })
      .join('')

  if (!rawHeader) {
    return ['---', 'timeline:', formatBlock('  ').trimEnd(), '---', ''].join(eol)
  }

  const { prefix, body, suffix } = splitHeaderParts(rawHeader, eol)
  const { map } = parseSafeFrontmatterBody(body)
  const pair = findMapPair(map, 'timeline')
  let next: string

  if (!pair) {
    const sep = body && !body.endsWith('\n') ? eol : ''
    next = body + sep + `timeline:${eol}` + formatBlock('  ')
  } else {
    if (!isScalar(pair.key) || !pair.key.range) throw unsafeFrontmatter()
    if (hasUnsafeYamlFeatures(pair.key) || hasUnsafeYamlFeatures(pair.value)) throw unsafeFrontmatter()
    const keyLineEnd = lineEndWithEol(body, pair.key.range[1])
    const val = pair.value
    if (!val || (isScalar(val) && (val.value === null || val.value === ''))) {
      next = body.slice(0, keyLineEnd) + formatBlock('  ') + body.slice(keyLineEnd)
    } else if (isSeq(val) && val.range) {
      const seqSlice = body.slice(val.range[0], val.range[1])
      const seqEnd = val.flow
        ? lineEndWithEol(body, val.range[1])
        : seqSlice.endsWith('\n')
          ? val.range[1]
          : lineEndWithEol(body, val.range[1])
      const itemCol = !val.flow ? val.range[0] - lineStart(body, val.range[0]) : 2
      const indent = ' '.repeat(Math.max(2, itemCol))
      const keyLineStart = lineStart(body, pair.key.range[0])
      const keyLine = body.slice(keyLineStart, keyLineEnd)
      const colonPos = keyLine.indexOf(':')
      const comment = keyLine.slice(colonPos + 1).match(/[ \t]+#[^\r\n]*/)?.[0] ?? ''
      const lineEol = keyLine.match(/\r?\n$/)?.[0] ?? eol
      const headerLine = val.flow
        ? body.slice(keyLineStart, keyLineStart + colonPos + 1) + comment + lineEol
        : keyLine
      next = body.slice(0, keyLineStart) + headerLine + formatBlock(indent) + body.slice(seqEnd)
    } else {
      throw unsafeFrontmatter()
    }
  }

  const check = parseDocument(next)
  const parsed = check.get('timeline')
  const json = isSeq(parsed) ? parsed.toJSON() : parsed
  if (check.errors.length || !Array.isArray(json) || json.length !== cleaned.length) {
    throw unsafeFrontmatter()
  }
  return prefix + next + suffix
}
