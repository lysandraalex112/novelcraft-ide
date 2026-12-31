import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { parseDocument } from 'yaml'
import { resemblesCredential, withoutAuthorNotes } from './authorPrivacy'
import { validBookName, validateExperiment } from './bookStarter'
import { isRecord } from './types'
import { splitFrontmatter } from './codec'
import { summarizeProse, type ImportFilePreview, type ImportKind, type ImportPlanPreview, type ProseCounts } from './importPlan'
import { computeWordStats } from './lint'
import { decodeManuscript, isExcludedManuscriptName } from './manuscript'
import { parseTavernAsset, type TavernImportedCard } from './tavernImport'

export type ImportSource = string | readonly string[]
export type InspectOptions = { scholar?: boolean; extraTavern?: readonly string[] }
export type SourceDocument = {
  file: ImportFilePreview
  hash: string
  source: string
  text?: string
  parts?: string[]
  tavern?: TavernImportedCard[]
  bytes?: Buffer
}

const skipFolders = /^(?:node_modules|vendor|dist|out|build|__MACOSX|说明文档|项目说明)$/i
const textFile = /\.(?:txt|md|markdown)$/i
const world = /设定|人物|角色|世界观|势力|法宝|境界|地理|词条|glossary|lore|^world$|^entities$/i
const outline = /大纲|细纲|卷纲|年表|时间线|剧情|outline|timeline/i
const chapter = /^(?:第[零〇一二两三四五六七八九十百千万\d]+[章回节]|ch(?:apter)?[ _.-]*\d+|\d+[ _.-])/i
const maxFiles = 5000
const maxBytes = 96 * 1024 * 1024
const fingerprint = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const collate = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10000 }

function numeral(value: string) {
  let total = 0, group = 0, n = 0
  for (const c of value.replaceAll('两', '二').replaceAll('〇', '零')) {
    if (c === '万') { total += (group + n || 1) * 10000; group = n = 0 }
    else if (units[c]) { group += (n || 1) * units[c]; n = 0 }
    else n = n * 10 + '零一二三四五六七八九'.indexOf(c)
  }
  return String(total + group + n)
}

function orderKey(name: string) {
  return name.replace(/(^|[\\/]|第)([零〇一二两三四五六七八九十百千万]{1,12})(?=[卷部章回节集篇 .、_-]|$)/gu,
    (_, prefix: string, number: string) => prefix + numeral(number))
}

function countHabits(parts: readonly string[]): ProseCounts {
  const result = { chapters: parts.length, words: 0, corner: 0, curly: 0, paragraphs: 0, indented: 0 }
  for (const part of parts) {
    const body = withoutAuthorNotes(splitFrontmatter(part).body).replace(/^\uFEFF/, '')
    const lines = body.split(/\r?\n/).filter(line => line.trim() && !/^#{1,6}\s|^第[零〇一二两三四五六七八九十百千万\d]+[卷回章节]/.test(line.trimStart()))
    result.words += computeWordStats([body]).hanChars
    for (const line of lines) {
      result.paragraphs++
      if (line.startsWith('　　')) result.indented++
      result.corner += line.match(/[「」]/g)?.length ?? 0
      result.curly += line.match(/[“”]/g)?.length ?? 0
    }
  }
  return result
}

export function inferProseHabits(parts: string | readonly string[]) {
  return summarizeProse([countHabits(typeof parts === 'string' ? [parts] : parts)])
}

function classifyText(name: string, text: string, scholar: boolean): ImportKind {
  const file = path.posix.parse(name).name
  const dirs = name.split('/').slice(0, -1)
  if (dirs.some(dir => /^(?:sources|原典|文献)$/i.test(dir)) || (scholar && /文献|原典|史料|参考资料/.test(file))) return 'sources'
  // A chapter can contain e.g. “第十章 人物设定” or an in-story heading "境界".
  if (dirs.some(dir => /^(?:chapters|正文)$/i.test(dir)) || chapter.test(file)) return 'chapters'
  const heading = withoutAuthorNotes(splitFrontmatter(text).body).replace(/^\uFEFF/, '').match(/^#\s+([^\r\n]{1,120})/m)?.[1] ?? ''
  if ([file, ...dirs].some(s => outline.test(s))) return 'outline'
  if ([file, ...dirs, heading].some(s => world.test(s))) return 'world'
  return 'chapters'
}

// Structured bibliography is copied as data, never interpreted as a prompt,
// an executable project file, a Markdown card or a measured result.
function sourceData(name: string, bytes: Buffer) {
  if (bytes.length > 1024 * 1024) return false
  const raw = bytes.toString('utf8').replace(/^\uFEFF/, '')
  const privateKey = /(?:^|[,\s{"'])[\w-]*(?:api[_-]?key|token|password|private[_-]?key|secret|authorization|密钥|密码|口令)["']?[ \t]*(?:[:,=]|$)/imu
  if (!raw.trim() || /[\0\uFFFD]/.test(raw) || privateKey.test(raw) || resemblesCredential(raw)) return false
  try {
    if (/\.csv$/i.test(name)) return /^[^\n]*,[^\n]*\n[^\n]+/u.test(raw)
    let data: unknown
    if (/\.json$/i.test(name)) data = JSON.parse(raw)
    else {
      const doc = parseDocument(raw, { uniqueKeys: true })
      if (doc.errors.length || doc.warnings.length) return false
      data = doc.toJS({ maxAliasCount: 0 })
    }
    if (!Array.isArray(data) && !isRecord(data)) return false
    const plain = JSON.stringify(data)
    return !privateKey.test(plain) && !resemblesCredential(plain)
  } catch { return false }
}

function isTavern(name: string, bytes: Buffer) {
  if (/\.png$/i.test(name)) return true
  // A metric table with a "name" column isn't a character card.
  try {
    const value: unknown = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))
    if (!isRecord(value)) return false
    if (value.spec === 'chara_card_v2' || value.spec === 'chara_card_v3') return true
    if (Array.isArray(value.entries) || isRecord(value.entries)) return true
    const data = isRecord(value.data) ? value.data : value
    return typeof data.name === 'string' &&
      ['description', 'personality', 'scenario', 'character_book', 'first_mes', 'mes_example', 'creator_notes', 'tags'].some(k => Object.hasOwn(data, k))
  } catch { return false }
}

function gather(input: ImportSource, extra: readonly string[]) {
  const selected = typeof input === 'string' ? [input] : [...input]
  if (!selected.length) throw new Error('请选择小说文件夹或文稿。')
  const items: { source: string; name: string; extra: boolean }[] = []
  let visits = 0
  const seen = new Set<string>()
  const roots: string[] = []
  const walk = (source: string, name: string, depth: number, card: boolean) => {
    if (++visits > 20000 || items.length >= maxFiles || depth > 32) throw new Error('目录太大，请只选择这本书的文件夹，或分批迁入。')
    const stat = fs.lstatSync(source)
    if (stat.isSymbolicLink()) {
      if (depth === 0) throw new Error('请选择原件，不能从链接导入。')
      return
    }
    const leaf = path.basename(source)
    if (isExcludedManuscriptName(leaf) || /^(?:说明文档|安装说明|读我|书稿说明|CLAUDE|GEMINI|SECURITY|CHANGELOG|package(?:-lock)?|tsconfig|book\.ya?ml)(?:[._ -]|$)/i.test(leaf)) return
    if (stat.isDirectory() && !card) {
      if (depth === 0) roots.push(fs.realpathSync(source))
      if (skipFolders.test(leaf)) return
      for (const child of fs.readdirSync(source)) {
        if (child.startsWith('.') || skipFolders.test(child)) continue
        walk(path.join(source, child), depth ? name + '/' + child : child, depth + 1, false)
      }
      return
    }
    if (!stat.isFile() || !/\.(?:txt|md|markdown|png|json|csv|ya?ml)$/i.test(leaf)) return
    if (resemblesCredential(name) || /[\u0000-\u001f\\\u202a-\u202e\u2066-\u2069]/u.test(name) || name.length > 2048) {
      throw new Error('文件名含有敏感内容或不能显示的字符，请先检查。')
    }
    const canonical = fs.realpathSync(source)
    const key = process.platform === 'win32' ? canonical.toLowerCase() : canonical
    if (!seen.has(key)) items.push({ source: canonical, name, extra: card })
    seen.add(key)
  }
  for (const raw of [...selected, ...extra]) {
    const source = path.resolve(raw)
    if (source === path.parse(source).root) throw new Error('请选择这本书的文件夹，不能扫描整个磁盘。')
    walk(source, path.basename(source), 0, !selected.includes(raw))
  }
  items.sort((a, b) => collate.compare(orderKey(a.name), orderKey(b.name)) ||
    collate.compare(a.name, b.name) || (a.source < b.source ? -1 : 1))
  return { items, roots, selected }
}

export function readImportSource(input: ImportSource, options: InspectOptions = {}) {
  const { items, roots, selected } = gather(input, options.extraTavern ?? [])
  const documents: SourceDocument[] = []
  let total = 0, skipped = 0, n = 0
  const scan = createHash('sha256').update(options.scholar ? 'scholar' : 'novel')
  for (const { source, name, extra } of items) {
    const stat = fs.lstatSync(source)
    if (!stat.isFile() || stat.size > maxBytes || (total += stat.size) > maxBytes) {
      throw new Error('文件已变化或超过单次 96 MB 限制，请选择较小的文稿目录。')
    }
    const bytes = fs.readFileSync(source)
    const hash = fingerprint(bytes)
    const id = fingerprint(source)
    scan.update(extra ? '+' : '=').update(id).update(hash)
    const file: ImportFilePreview = { id, name, kind: 'skip', encoding: '', choices: [], counts: countHabits([]), cards: 0, supplement: extra }
    const doc: SourceDocument = { file, hash, source }
    const resultDir = /(?:^|\/)results\//i.test(name)
    const sourceDir = /(?:^|\/)(?:sources|原典|文献)\//i.test(name) ||
      (options.scholar && /文献|原典|史料|书目|参考资料/.test(path.posix.basename(name)))
    if (textFile.test(name) && !extra) {
      const first = decodeManuscript(bytes)[0]
      if (!first) { skipped++; continue }
      if (resemblesCredential(first.text) || resemblesCredential(JSON.stringify(splitFrontmatter(first.text).meta))) {
        throw new Error('文稿中疑似含有凭据，请先移除敏感内容后再导入。')
      }
      doc.text = first.text
      doc.parts = first.chapters
      n += first.chapters.length
      if (n > 10000) throw new Error('拆分后章节过多，请按书或分卷导入。')
      file.encoding = first.encoding
      file.kind = classifyText(name, first.text, !!options.scholar)
      file.choices = ['chapters', 'world', 'outline', ...(options.scholar || file.kind === 'sources' ? ['sources' as const] : []), 'skip']
      file.counts = countHabits(first.chapters)
    } else if (!extra && sourceDir && !resultDir && /\.(csv|json|ya?ml)$/i.test(name)) {
      if (!sourceData(name, bytes)) { skipped++; continue }
      doc.bytes = bytes
      file.kind = 'sources'
      file.encoding = 'utf-8'
      file.choices = ['sources', 'skip']
    } else if (!extra && (options.scholar || resultDir) && /\.(csv|json|ya?ml)$/i.test(name) &&
               !(name.toLowerCase().endsWith('.json') && !resultDir && isTavern(name, bytes))) {
      try {
        if (bytes.length > 1024 * 1024) throw new Error()
        validateExperiment(path.basename(name), bytes)
      } catch { skipped++; continue }
      doc.bytes = bytes
      file.kind = 'results'
      file.encoding = 'utf-8'
      file.choices = ['results', 'skip']
    } else if (/\.(png|json)$/i.test(name) && (extra || isTavern(name, bytes))) {
      const result = parseTavernAsset(name, bytes)
      if (!result.ok) {
        if (extra) throw new Error(result.message)
        skipped++
        continue
      }
      doc.tavern = result.cards
      file.kind = 'tavern'
      file.choices = ['tavern', 'skip']
      file.cards = result.cards.length
      file.encoding = /\.png$/i.test(name) ? 'png' : 'json'
    } else { skipped++; continue }
    documents.push(doc)
  }
  if (!documents.length) throw new Error('没有读到可导入的文稿，请选择 TXT、Markdown 或包含正文的文件夹。')
  const files = documents.map(d => d.file)
  const name = roots.length ? path.basename(roots[0]) : selected.length > 1 ? path.basename(path.dirname(selected[0])) : path.parse(selected[0]).name
  const title = validBookName(name) && !resemblesCredential(name) ? name : '旧稿'
  const preview: ImportPlanPreview = {
    sourceId: fingerprint(JSON.stringify(selected.map(f => path.resolve(f)).sort())),
    id: scan.digest('hex'), name: selected.length > 1 ? selected.length + ' 份文稿' : title,
    title, files, skipped, habits: summarizeProse(files.filter(f => f.kind === 'chapters').map(f => f.counts)),
  }
  return { preview, documents, roots }
}

export function inspectImportSource(input: ImportSource, options?: InspectOptions): ImportPlanPreview {
  return readImportSource(input, options).preview
}
