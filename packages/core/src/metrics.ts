import { parseDocument } from 'yaml'
import { isRecord } from './types'
import { parseYamlMap } from './yaml'

type Value = string | number
const scalar = (v: unknown): v is Value => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))
const validKey = (name: string) => !!name.trim() && name === name.trim() && !/[.\r\n\u0000]/.test(name) &&
  !['__proto__', 'constructor', 'prototype'].includes(name)

// Recognize the simple interchange format only. Existing explicitly bound tables
// retain their row/column semantics and are never guessed from an arbitrary CSV.
export function readMetricCsv(raw: string): Record<string, Value> | undefined {
  const rows = raw.replace(/^\uFEFF/, '').split(/\r?\n/).filter(r => r.trim())
  if (rows.length > 501 || !/^metric\s*,\s*value$/i.test(rows.shift()?.trim() ?? '')) return
  const metrics: Record<string, Value> = Object.create(null)
  const seen = new Set<string>()
  for (const row of rows) {
    const parts = row.split(',').map(x => x.trim())
    const [key, value] = parts
    if (parts.length !== 2 || !validKey(key) || !value || /["\u0000]/.test(row) || key.startsWith('#')) return
    const id = key.toLowerCase()
    if (id === 'metric' || id === 'value' || seen.has(id)) return
    seen.add(id)
    metrics[key] = Number.isFinite(Number(value)) ? Number(value) : value
  }
  return metrics
}

export function readStandaloneMetrics(name: string, raw: string): Record<string, Value> | undefined {
  if (/[\u0000\uFFFD]/.test(raw)) return
  if (/\.csv$/i.test(name)) return readMetricCsv(raw)
  try {
    const text = raw.replace(/^\uFEFF/, '')
    const json = /\.json$/i.test(name)
    // JSON.parse silently keeps the last duplicate. Check the source as well,
    // then compare every field against the parser used by the workbench.
    const doc = parseDocument(text, { uniqueKeys: true })
    if (doc.errors.length || doc.warnings.length) return
    const parsed: unknown = doc.toJS({ maxAliasCount: 0 })
    const data: unknown = json ? JSON.parse(text) : parseYamlMap(raw)
    if (!isRecord(data) || !isRecord(parsed)) return
    const entries = Object.entries(data)
    if (entries.length !== Object.keys(parsed).length) return
    const metrics: Record<string, Value> = Object.create(null)
    const seen = new Set<string>()
    for (const [key, value] of entries) {
      if (!validKey(key) || !scalar(value) || !Object.hasOwn(parsed, key) || value !== parsed[key] ||
          (typeof value === 'string' && (!value.trim() || /[\0\r\n]/.test(value))) || seen.has(key.toLowerCase())) return
      seen.add(key.toLowerCase())
      metrics[key] = value
    }
    return metrics
  } catch {
    return
  }
}
