import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { withoutAuthorNotes } from './authorPrivacy'
import { bookDestination, cardText, resolveBookshelf, validBookName, writeImportedTavernCards } from './bookStarter'
import { splitFrontmatter } from './codec'
import { readImportSource, type ImportSource, type InspectOptions } from './importInspector'
import { resolveImportPlan, type ImportChoices, type ImportKind } from './importPlan'
import { initializeStoryHistory } from './git'
import { chapterDocument } from './manuscript'

export type ConfirmedMigrationPlan = InspectOptions & {
  sourcePath: ImportSource
  previewId: string
  shelf: string
  title: string
  choices: ImportChoices
  initializeHistory: boolean
}

export type WorldPart = { name: string; raw: string }

const validStem = (name: string, fallback: string) => validBookName(name) ? name : fallback
const labelOnly = /^(?:简介|性格|人物简介|身世|外貌|能力|背景|身份|年龄|关系|备注|现状|动机|剧情|设定|人物|角色|地点|人物设定|世界观|人物档案|基本信息|人物关系|角色介绍|生平|经历|小传|人物卡)$/

/** Work with offsets in the original string. Heading, preamble, comments, BOM
 * and separators all belong to exactly one output, even in a mixed-EOL file. */
export function splitWorldDocIntoEntries(raw: string, sourceName: string): WorldPart[] {
  const fallback = [{ name: path.parse(sourceName).name || '设定汇总', raw }]
  if (splitFrontmatter(raw).header) return fallback
  const candidates = new Map<string, { index: number; name: string }[]>()
  let fence = '', comment = false
  for (const line of raw.matchAll(/^[^\r\n]+/gm)) {
    const text = line[0].trim()
    if (fence) {
      if (text.startsWith(fence) && !text.slice(fence.length).replaceAll(fence[0], '').trim()) fence = ''
      continue
    }
    if (!comment) {
      const marker = text.match(/^(\x60{3,}|~{3,}|\$\$)/)?.[1]
      if (marker) {
        if (marker !== '$$' || !text.slice(2).endsWith('$$')) fence = marker
        continue
      }
      const m = text.match(/^(#{2,3})[ \t]+(.+?)(?:\s+#+)?$/)
        ?? text.match(/^(【)([^】]+)】(?:\s*.*)?$/)
        ?? text.match(/^(姓名)\s*[:：]\s*(.+)$/)
      if (m && !text.includes('<!--')) {
        const list = candidates.get(m[1]) ?? []
        list.push({ index: line.index, name: m[2].trim().replace(/^(?:人物|角色|地点|姓名)\s*[:：]\s*/, '') })
        candidates.set(m[1], list)
      }
    }
    for (const m of text.matchAll(/<!--|-->/g)) comment = m[0] === '<!--'
  }
  for (const style of ['##', '姓名', '【', '###']) {
    const list = candidates.get(style)
    if (!list || list.length < 2 || list.length > 1000) continue
    if (list.some(e => !validBookName(e.name) || e.name.length > 48 || labelOnly.test(e.name)) ||
      new Set(list.map(e => e.name.normalize('NFC').toLowerCase())).size !== list.length) continue
    return list.map(({ name, index }, i) => ({ name, raw: raw.slice(i ? index : 0, list[i + 1]?.index) }))
  }
  return fallback
}

function inside(root: string, target: string) {
  const rel = path.relative(root, target)
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep))
}

/** Resolve the nearest existing ancestor before creating a chosen preset.
 * This rejects a not-yet-created destination inside the source, including
 * aliases through an existing link. */
export function checkImportTarget(shelf: string, title: string, roots: string[]) {
  if (!validBookName(title)) throw new Error('请选取本机书柜并填写有效书名。')
  const destination = resolveBookshelf(shelf)
  if (roots.some(root => inside(root, destination))) throw new Error('请在原稿文件夹外选择书柜，原目录将保持不变。')
  if (fs.lstatSync(path.join(destination, title), { throwIfNoEntry: false })) throw new Error('书柜中已有同名文件或目录，请另取书名。')
  return destination
}

function sheet(raw: string, name: string, kind: 'character' | 'source' | 'concept') {
  if (splitFrontmatter(raw).header) return raw
  const eol = raw.match(/\r?\n/)?.[0] ?? '\n'
  const front = ['---', 'id: ' + kind + '-' + randomUUID(), 'type: ' + kind, 'name: ' + JSON.stringify(name), '---', ''].join(eol)
  return (raw.startsWith('\uFEFF') ? '\uFEFF' : '') + front + raw.replace(/^\uFEFF/, '')
}

function importStage(shelf: string) {
  const missing: string[] = []
  for (let dir = shelf; !fs.lstatSync(dir, { throwIfNoEntry: false }); dir = path.dirname(dir)) {
    if (path.dirname(dir) === dir) throw new Error('未找到书柜所在磁盘。')
    missing.push(dir)
  }
  const created: string[] = []
  function clearEmpty() {
    // Track actual mkdir calls. A recursive mkdir's return value differs across runtimes.
    for (const dir of created.reverse()) {
      try { fs.rmdirSync(dir) } catch { break } // never remove a new sibling
    }
  }
  try {
    for (const dir of missing.reverse()) {
      fs.mkdirSync(dir)
      created.push(dir)
    }
    const stage = fs.mkdtempSync(path.join(shelf, '.novelcraft-import-'))
    const initial = fs.lstatSync(stage)
    function checkStage() {
      const stat = fs.lstatSync(stage)
      if (path.dirname(stage) !== shelf || !path.basename(stage).startsWith('.novelcraft-import-') ||
          path.relative(stage, fs.realpathSync(stage)) || !stat.isDirectory() ||
          stat.dev !== initial.dev || stat.ino !== initial.ino) throw new Error('临时目录已变化，已停止迁入。')
    }
    return { stage, checkStage, discard() {
      checkStage()
      fs.rmSync(stage, { recursive: true, force: true })
      clearEmpty()
    } }
  } catch (error) { clearEmpty(); throw error }
}

export function stageExistingBook(plan: ConfirmedMigrationPlan) {
  const { preview, documents, roots } = readImportSource(plan.sourcePath, plan)
  if (preview.id !== plan.previewId) throw new Error('原件已变化，请重新选择并核对文件。')
  const { onlyProse, skeleton, overrides } = plan.choices
  const { files, habits } = resolveImportPlan(preview, overrides)
  if (!habits.chapters) throw new Error('请至少选择一份正文。')
  const shelf = checkImportTarget(plan.shelf, plan.title, roots)
  const target = bookDestination(shelf, plan.title, true)
  const { stage, checkStage, discard } = importStage(shelf)
  const reserved = new Set<string>()
  const tracked = new Set<string>()
  const mapping: { source: string; sha256: string; kind: ImportKind; paths: string[] }[] = []
  const key = (file: string) => file.normalize('NFC').toLowerCase()
  const write = (relative: string, content: string | Buffer) => {
    const file = path.join(stage, ...relative.split('/'))
    if (!inside(stage, file) || reserved.has(key(relative))) throw new Error('迁入文件重名，请检查文稿。')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content, { flag: 'wx' })
    reserved.add(key(relative))
    if (!relative.startsWith('.novel/')) tracked.add(relative.split('/')[0])
    return relative
  }
  const uniqueName = (dir: string, name: string, extension: string) => {
    let next = name
    for (let i = 2; reserved.has(key(dir + '/' + next + extension)); i++) next = name.slice(0, 90) + '-' + i
    return next
  }
  const checkTarget = () => {
    checkStage()
    if (fs.lstatSync(target, { throwIfNoEntry: false })) throw new Error('已有同名书稿，请更换书名。')
  }
  try {
    write('.gitignore', '.novel/cache/\n.novel/tasks/\n.novel/drafts/\n.novel/import-manifest.json\n.novel/branches.yaml\n')
    write('book.yaml', 'title: ' + JSON.stringify(plan.title) + '\nkind: ' + (plan.scholar ? 'academic' : 'novel') + '\n')
    const chapterIds = new Set<string>()
    let count = 0, worldCount = 0, outlines = 0, firstChapter = 'ch-0001'
    for (const [i, doc] of documents.entries()) {
      const { kind, id, name } = files[i]
      if (kind === 'skip' || (onlyProse && kind !== 'chapters')) continue
      const paths: string[] = []
      mapping.push({ source: id, sha256: doc.hash, kind, paths })
      const stem = path.posix.parse(name).name
      if (kind === 'chapters' && doc.parts) {
        for (const part of doc.parts) {
          const chapter = chapterDocument(part, count++)
          const original = splitFrontmatter(part).meta.id
          const id = typeof original === 'string' && original.trim() ? original.trim() : chapter.id
          if (chapterIds.has(id)) throw new Error('两章使用了同一章节标识。请在「核对文件归类」中略过重复稿，或在副本中调整文件头。')
          chapterIds.add(id)
          if (count === 1 && /^[\w-]{1,80}$/.test(id)) firstChapter = id
          paths.push(write('chapters/vol-01/' + chapter.id + '.md', chapter.raw))
        }
      } else if (kind === 'world' && doc.text) {
        const parts = splitWorldDocIntoEntries(doc.text, name)
        for (const part of parts) {
          const title = uniqueName('world', validStem(part.name, '设定汇总'), '.md')
          const character = /角色|人物|姓名|character/i.test(stem + withoutAuthorNotes(part.raw).slice(0, 120))
          paths.push(write('world/' + title + '.md', sheet(part.raw, title, character ? 'character' : 'concept')))
          worldCount++
        }
      } else if (kind === 'outline' && doc.text) {
        const title = outlines++ ? uniqueName('plots', validStem(stem, '大纲'), '.md') : 'outline'
        paths.push(write('plots/' + title + '.md', doc.text))
      } else if (kind === 'sources' && doc.text) {
        const title = uniqueName('sources', validStem(stem, '原典'), '.md')
        paths.push(write('sources/' + title + '.md', sheet(doc.text, title, 'source')))
      } else if ((kind === 'sources' || kind === 'results') && doc.bytes) {
        const ext = path.posix.extname(name)
        const title = uniqueName(kind, validStem(stem, kind === 'sources' ? '书目' : '数据'), ext)
        paths.push(write(kind + '/' + title + ext, doc.bytes))
      } else if (kind !== 'tavern' || !doc.tavern) {
        throw new Error('无法按指定归类迁入这份文件，请重新核对。')
      }
    }
    // Resolve author-provided files first so an imported card never takes their name.
    if (!onlyProse) {
      const byId = new Map(mapping.map(m => [m.source, m]))
      for (const { file, tavern } of documents) {
        const m = byId.get(file.id)
        if (m?.kind !== 'tavern' || !tavern) continue
        const written = writeImportedTavernCards(stage, tavern, { firstChapter })
        for (const item of written) m.paths.push(path.relative(stage, item).split(path.sep).join('/'))
        worldCount += written.length
        tracked.add('world')
      }
    }
    write('.novel/import-manifest.json', JSON.stringify({ schema: 1, fingerprint: preview.id, files: mapping }, null, 2) + '\n')
    let closed = false
    return {
      stage, target, habits, outlines, worldCount, mapping, checkTarget,
      discard() {
        if (closed) return
        closed = true
        discard()
      },
      commit(fallbackSkeleton = false) {
        if (closed) throw new Error('这次迁入已经结束。')
        checkTarget()
        if (!onlyProse && (skeleton || fallbackSkeleton)) {
          if (!worldCount) write('world/角色小卡.md', cardText('character', '角色小卡', 'character-' + randomUUID(),
            '## 身份\n\n## 口吻\n\n## 想做的事\n', firstChapter))
          if (!outlines) write('plots/outline.md', '# 故事大纲\n\n## 开端\n\n## 转折\n\n## 结局\n')
        }
        // Git only sees named top-level content. Avoid ARG_MAX on long serials.
        const history = plan.initializeHistory && initializeStoryHistory(stage, [...tracked])
        checkTarget()
        fs.renameSync(stage, target)
        closed = true
        return { root: target, chapters: count, worldCount, outlines, history, habits }
      },
    }
  } catch (error) {
    discard()
    throw error
  }
}

export function migrateExistingBook(plan: ConfirmedMigrationPlan) {
  const staged = stageExistingBook(plan)
  try { return staged.commit() } finally { staged.discard() }
}
