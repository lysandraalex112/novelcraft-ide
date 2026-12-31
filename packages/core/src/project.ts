import fs from 'node:fs'
import path from 'node:path'
import { initializeStoryHistory, isGitRepo } from './git'
import type { TavernImportedCard } from './tavernImport'
import { applyBookBrief, writeImportedTavernCards, type BookBrief, type StarterSpec } from './bookStarter'
import type { BookTemplateKind } from './types'

export type InitBookOptions = {
  template?: BookTemplateKind
  subtitle?: string
  brief?: BookBrief
  starter?: StarterSpec
  initializeHistory?: boolean
  tavernCards?: TavernImportedCard[]
}

const DEFAULT_GITIGNORE = '.novel/cache/\n.novel/tasks/\n.novel/branches.yaml\n.novel/drafts/\n.novel/import-manifest.json\n'
const CLONE_SKIP_DIRS = new Set(['.git', '.novel', 'node_modules', 'dist', 'out'])

function buildBookYaml(title: string, kind: 'novel' | 'academic', subtitle?: string): string {
  const lines = [`title: ${JSON.stringify(title.trim())}`, `kind: ${kind}`]
  if (subtitle?.trim()) {
    lines.push(`subtitle: ${JSON.stringify(subtitle.trim())}`)
  }
  return lines.join('\n') + '\n'
}

// The caller chooses an empty directory. No existing worktree or book is modified.
export function initNovelProject(
  root: string,
  title: string,
  exampleOrOptions: boolean | InitBookOptions = false,
) {
  const cleanTitle = title.trim()
  if (!cleanTitle) throw new Error('请填写书名。')
  if (!fs.statSync(root).isDirectory() || fs.readdirSync(root).length || isGitRepo(root)) {
    throw new Error('请使用空文件夹，以免覆盖书稿。')
  }

  const options: InitBookOptions =
    typeof exampleOrOptions === 'boolean'
      ? { template: exampleOrOptions ? 'example' : 'novel' }
      : exampleOrOptions
  const template: BookTemplateKind = options.template ?? 'novel'
  const kind: 'novel' | 'academic' = template === 'academic' ? 'academic' : 'novel'

  const files: Record<string, string> = {
    '.gitignore': DEFAULT_GITIGNORE,
    'book.yaml': buildBookYaml(cleanTitle, kind, options.subtitle),
    '.novel/lexicon/banned_words.txt': '# 每行一条待检查的词语\n',
    '.novel/lexicon/ai_cliches.txt': '# 可以添加需要留意的套话\n',
    'plots/foreshadowing.yaml': 'items: []\n',
  }

  if (template === 'academic') {
    files['book/style_guide.md'] = `# ${cleanTitle}\n\n## 论证规范与引注体例\n`
    files['chapters/sec-01/ch-001.md'] =
      '---\nid: ch-001\ntitle: 导论\norder: 1\nstatus: drafting\n---\n核心概念辨析可参见 [@src-01] 与实盘指标 [[核心原典]]。\n'
    files['sources/核心原典.md'] = [
      '---',
      'id: src-01',
      'name: 核心原典',
      'type: source',
      'availableFromChapter: ch-001',
      'dataFile: results/metrics.json',
      'dataKey: baseline_score',
      'unit: pts',
      '---',
      '核心文献多版本对照示例。',
      '## 原文',
      '此处保留第一版或原文表述。',
      '## 译注',
      '此处保留修订版或译注表述。',
      '',
    ].join('\n')
    files['results/metrics.json'] = JSON.stringify({ baseline_score: 0.85 }, null, 2) + '\n'
  } else {
    files['book/style_guide.md'] = `# ${cleanTitle}\n\n## 文风与叙事视角\n`
    files['chapters/vol-01/ch-001.md'] = '---\nid: ch-001\ntitle: 开篇\norder: 1\nstatus: drafting\n---\n'
    if (template === 'example') {
      files['chapters/vol-01/ch-001.md'] =
        '---\nid: ch-001\ntitle: 断桥听雪\norder: 1\n---\n朔风卷雪，林风收起残缺玉简。\n\n桥下有人轻轻叩了三下。\n'
      files['chapters/vol-01/ch-002.md'] =
        '---\nid: ch-002\ntitle: 寒毒暗涌\norder: 2\n---\n苏晴挑灯进了药堂。林风俯身把冻住的左手藏进袖口。\n'
      files['entities/characters/林风.md'] =
        '---\nname: 林风\ntype: character\navailableFromChapter: ch-001\ncurrentState:\n  health: 左臂寒毒未清\n---\n青云宗外门剑修。\n'
      files['entities/characters/苏晴.md'] =
        '---\nname: 苏晴\ntype: character\navailableFromChapter: ch-001\n---\n巡山执事。\n'
      files['entities/locations/药堂.md'] =
        '---\nname: 药堂\ntype: location\navailableFromChapter: ch-001\n---\n青云宗山脚。\n'
      files['plots/foreshadowing.yaml'] =
        'items:\n  - id: fs-001\n    title: 桥下的叩击\n    keyword: 残缺玉简\n    status: open\n    plantedChapter: ch-001\n'
    }
  }

  if (template === 'academic' && options.starter?.citationMode === 'footnote') {
    files['chapters/sec-01/ch-001.md'] = files['chapters/sec-01/ch-001.md']
      .replace('可参见 [@src-01]', '可参见脚注[^1]') + '\n[^1]: [@src-01] 版本与页码待补。\n'
  }
  applyBookBrief(files, template, options.brief, options.starter)
  for (const [name, text] of Object.entries(files)) {
    const dst = path.join(root, ...name.split('/'))
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    fs.writeFileSync(dst, text, { flag: 'wx', encoding: 'utf8' })
  }
  const created = Object.keys(files)
  if (options.tavernCards?.length) {
    for (const file of writeImportedTavernCards(root, options.tavernCards, { firstChapter: 'ch-001' })) {
      created.push(path.relative(root, file).split(path.sep).join('/'))
    }
  }
  const history = options.initializeHistory !== false && initializeStoryHistory(root, created)
  return {
    created,
    history,
    message: options.initializeHistory === false ? '已创建书稿，按偏好使用本机快照。' : history ? '已建立书稿和主线。' : '已创建书稿，版本历史初始化未完成。',
  }
}

function stripExampleFlagFromChapter(content: string): string {
  const m = content.match(/^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)(\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$))/)
  if (!m) return content
  const headerLines = m[2].split(/\r?\n/)
  const filtered = headerLines.filter((line) => !/^novelcraftExample:\s*true\s*$/.test(line))
  if (filtered.length === headerLines.length) return content
  const eol = m[1].includes('\r\n') ? '\r\n' : '\n'
  return m[1] + filtered.join(eol) + m[3] + content.slice(m[0].length)
}

function collectCloneableFiles(srcRoot: string, currentDir: string, out: string[]) {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true })
  entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
  for (const entry of entries) {
    if (CLONE_SKIP_DIRS.has(entry.name)) continue
    const full = path.join(currentDir, entry.name)
    if (entry.isDirectory()) {
      collectCloneableFiles(srcRoot, full, out)
    } else if (entry.isFile()) {
      const rel = path.relative(srcRoot, full).split(path.sep).join('/')
      out.push(rel)
    }
  }
}

/**
 * Clones an existing book directory into an empty folder as an independent project:
 * excludes `.git` / `.novel` / `node_modules`, strips `novelcraftExample: true` from chapters,
 * ensures `.gitignore` and `book.yaml`, and initializes a fresh local Git `main` baseline.
 */
export function cloneBookDirectory(
  sourceBookRoot: string,
  targetEmptyDir: string,
  newTitle?: string,
): { created: string[]; history: boolean; message: string } {
  const src = path.resolve(sourceBookRoot)
  const dst = path.resolve(targetEmptyDir)
  if (!fs.existsSync(src) || !fs.statSync(src).isDirectory()) {
    throw new Error('未找到源书稿目录。')
  }
  if (!fs.existsSync(dst)) {
    fs.mkdirSync(dst, { recursive: true })
  }
  if (!fs.statSync(dst).isDirectory() || fs.readdirSync(dst).length || isGitRepo(dst)) {
    throw new Error('请使用空文件夹存放复制的新书，以免覆盖已有文件。')
  }

  const relFiles: string[] = []
  collectCloneableFiles(src, src, relFiles)
  const created: string[] = []
  const isAcademic = fs.existsSync(path.join(src, 'sources')) || fs.existsSync(path.join(src, 'results'))

  for (const rel of relFiles) {
    const fromPath = path.join(src, ...rel.split('/'))
    const toPath = path.join(dst, ...rel.split('/'))
    fs.mkdirSync(path.dirname(toPath), { recursive: true })
    if (rel.startsWith('chapters/') && rel.toLowerCase().endsWith('.md')) {
      const raw = fs.readFileSync(fromPath, 'utf8')
      fs.writeFileSync(toPath, stripExampleFlagFromChapter(raw), 'utf8')
    } else if (rel === 'book.yaml' && newTitle?.trim()) {
      continue
    } else {
      fs.copyFileSync(fromPath, toPath)
    }
    created.push(rel)
  }

  if (!created.includes('.gitignore')) {
    fs.writeFileSync(path.join(dst, '.gitignore'), DEFAULT_GITIGNORE, 'utf8')
    created.push('.gitignore')
  }

  const bookYamlPath = path.join(dst, 'book.yaml')
  if (newTitle?.trim() || !fs.existsSync(bookYamlPath)) {
    const finalTitle = newTitle?.trim() || path.basename(dst) || path.basename(src)
    fs.writeFileSync(
      bookYamlPath,
      buildBookYaml(finalTitle, isAcademic ? 'academic' : 'novel'),
      'utf8',
    )
    if (!created.includes('book.yaml')) created.push('book.yaml')
  }

  const history = initializeStoryHistory(dst, created)
  return {
    created,
    history,
    message: history ? '已复制为独立书稿并建立主线。' : '已复制为独立书稿，版本历史初始化未完成。',
  }
}
