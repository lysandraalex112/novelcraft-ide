import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { isBookRootDir } from './bookshelf'
import { isValidImportTitle } from './manuscript'
import type { BookTemplateKind } from './types'
import { resemblesCredential } from './authorPrivacy'
import { readStandaloneMetrics } from './metrics'
import {
  academicDisciplines,
  genrePresets,
  povPresets,
  proseStylePresets,
  quoteStyleNames,
  STANDARD_AI_CLICHES,
  STRICT_AI_CLICHES,
  type AntiAiLevel, type CreatorPersona, type CitationMode, type LightCardMode,
  type CreativeMode,
  type DisciplineKey,
  type GenreKey,
  type PovPreset,
  type ProseStyleKey,
  type QuoteStyleKind,
} from '../../shared/authorPresets'
import type { TavernImportedCard } from './tavernImport'

export type BookBrief = { style: string; world: string; role: string; study: string }

export type StarterSpec = {
  persona?: CreatorPersona
  lightCardMode?: LightCardMode
  citationMode?: CitationMode
  creativeMode?: CreativeMode
  genres?: readonly GenreKey[]
  pov?: PovPreset
  proseStyles?: readonly ProseStyleKey[]
  antiAi?: AntiAiLevel
  quoteStyle?: QuoteStyleKind
  tavern?: { strictKnowledge: boolean; voiceGuard: boolean; dialogueTension: boolean }
  disciplines?: readonly DisciplineKey[]
  academicStrictness?: 'standard' | 'strict'
  brief?: BookBrief
}

export const cardKinds = {
  character: { title: '人物', folder: 'entities/characters' },
  location: { title: '地点', folder: 'entities/locations' },
  concept: { title: '概念与设定', folder: 'entities/concepts' },
  source: { title: '原典', folder: 'sources' },
  proposition: { title: '命题', folder: 'sources' },
} as const
export type CardKind = keyof typeof cardKinds

export function cardText(
  kind: CardKind,
  name: string,
  id: string,
  body: string,
  chapter?: string,
  extra?: { aliases?: string[]; summary?: string; state?: Record<string, string> },
) {
  const lines = ['---', 'id: ' + id, 'name: ' + JSON.stringify(name), 'type: ' + kind]
  if (extra?.aliases?.length) {
    lines.push('aliases: [' + extra.aliases.map(a => JSON.stringify(a)).join(', ') + ']')
  }
  if (extra?.summary?.trim()) {
    lines.push('summary: ' + JSON.stringify(extra.summary.trim()))
  }
  if (chapter) lines.push('availableFromChapter: ' + JSON.stringify(chapter))
  if (extra?.state && Object.keys(extra.state).length) {
    lines.push('currentState:')
    for (const [k, v] of Object.entries(extra.state)) {
      lines.push(`  ${k}: ${JSON.stringify(v)}`)
    }
  }
  return [...lines, '---', body, ''].join('\n')
}

export function buildStyleGuideFromStarter(template: BookTemplateKind, starter?: StarterSpec): string[] {
  if (!starter || template === 'example') return []
  const sections: string[] = []
  const mode = starter.creativeMode ?? (template === 'academic' ? 'academic' : 'novel')

  if (mode !== 'academic') {
    const bullets: string[] = []
    if (starter.pov) bullets.push(`- 叙事视角：${povPresets[starter.pov].label}（${povPresets[starter.pov].desc}）`)
    if (starter.proseStyles?.length) {
      for (const key of starter.proseStyles) {
        bullets.push(`- ${proseStylePresets[key].label}：${proseStylePresets[key].hint}`)
      }
    }
    if (starter.quoteStyle) bullets.push(`- 引号体例：${quoteStyleNames[starter.quoteStyle]}`)
    if (starter.genres?.length) {
      for (const g of starter.genres) {
        if (genrePresets[g]?.styleHint) bullets.push(`- ${genrePresets[g].short}偏好：${genrePresets[g].styleHint}`)
      }
    }
    if (bullets.length) sections.push(`## 预设叙事与语感\n\n${bullets.join('\n')}`)

    if (starter.tavern) {
      const tavernRules: string[] = []
      if (starter.tavern.strictKnowledge) tavernRules.push('- 严格角色知情隔离：禁止角色提及尚未目击或未在剧情时间线内获知的情报。')
      if (starter.tavern.voiceGuard) tavernRules.push('- 台词口吻试词保护：改动角色对白时须保持其性格、身份与既有口癖。')
      if (starter.tavern.dialogueTension) tavernRules.push('- 对话与动作张力优先：少用旁白总结心理，用交锋与微动作推进情绪。')
      if (tavernRules.length) sections.push(`## 角色与对话约定\n\n${tavernRules.join('\n')}`)
    }
  }

  if (mode !== 'novel' && (starter.disciplines?.length || starter.academicStrictness === 'strict' || starter.citationMode)) {
    const rules = (starter.disciplines ?? []).map(d => `- ${academicDisciplines[d].label}：${academicDisciplines[d].guide}`)
    if (starter.citationMode) rules.unshift(starter.citationMode === 'footnote'
      ? '- 引注采用脚注。正文用 [^1]，文末以 [^1]: [@来源:页码] 列明版本与出处。'
      : '- 引注随文标示。在相应语句后用 [@来源:页码] 注明版本与出处。')
    if (starter.academicStrictness === 'strict') {
      rules.push('- 严格校验：数值须附量纲与来源文件，引文须标注具体卷次/页码，缺证据处标待核实。')
    }
    sections.push(`## 考据与学科规范\n\n${rules.join('\n')}`)
  }

  return sections
}

// The native confirmation and the initializer share exactly this book-specific subset.
export function prepareBookBrief(template: BookTemplateKind, brief?: BookBrief, hybrid = false) {
  const parts: { title: string; body: string; file: string }[] = []
  const add = (title: string, body: string, file = 'book/style_guide.md') => {
    if (body.trim()) parts.push({ title, body: body.trim(), file })
  }
  if (brief && template !== 'example') {
    add('行文偏好', brief.style)
    if (template === 'novel') {
      add('角色试词约定', brief.role)
      add('世界观', brief.world, 'entities/concepts/世界观.md')
    }
    if (template === 'academic' || hybrid) {
      add('研究问题', brief.study, 'sources/研究问题.md')
    }
  }
  return parts
}

export function applyBookBrief(
  files: Record<string, string>,
  template: BookTemplateKind,
  brief?: BookBrief,
  starter?: StarterSpec,
) {
  // 1. Style guide sections from preset choices
  if (starter && template !== 'example') {
    const presetSections = buildStyleGuideFromStarter(template, starter)
    if (presetSections.length) {
      files['book/style_guide.md'] += '\n' + presetSections.join('\n\n') + '\n'
    }

    // 2. Anti-AI clichés lexicon
    if (starter.antiAi === 'off') {
      files['.novel/lexicon/ai_cliches.txt'] = '# 墨枢：仅使用自定义词库\n# 每行一条，留空则不检查套话。\n'
    } else if (starter.antiAi === 'standard' || starter.antiAi === 'strict') {
      const list = starter.antiAi === 'strict' ? STRICT_AI_CLICHES : STANDARD_AI_CLICHES
      files['.novel/lexicon/ai_cliches.txt'] = '# 墨枢初始化预设（可按个人语感增删）\n' + list.join('\n') + '\n'
    }

    // 3. Genre-specific starter cards (novel / hybrid)
    const mode = starter.creativeMode ?? (template === 'academic' ? 'academic' : 'novel')
    if (starter.persona === 'light' && mode === 'novel') {
      if (starter.lightCardMode !== 'blank') {
        files['world/角色小卡.md'] = cardText('character', '角色小卡', 'char-template-01',
          '## 身份与称呼\n\n## 说话习惯\n\n## 想做的事\n', 'ch-001')
      }
      if (starter.lightCardMode === 'memo') files['plots/outline.md'] = '# 故事备忘\n\n## 登场人物\n\n## 想写的场面\n\n## 留到以后\n'
    } else if (mode !== 'academic' && starter.genres?.length) {
      const primary = genrePresets[starter.genres[0]]
      if (primary) {
        const state: Record<string, string> = {}
        for (const field of primary.stateFields) {
          state[field.label] = field.sample || '待补充'
        }
        const tplBody = [
          '## 人物档案',
          `本卡由「${primary.label}」题材模板生成，可直接修改或另建新卡。`,
          '',
          '## 性格与底线',
          '- 填写角色最核心的欲望、弱点与行动准则。',
        ].join('\n')
        const indexed = starter.persona === 'webnovel'
        files[indexed ? 'world/主角设定卡.md' : 'entities/characters/主角设定模板.md'] = cardText('character', indexed ? '主角设定卡' : '主角设定模板', 'char-template-01', tplBody, 'ch-001', {
          summary: `${primary.short}主角状态属性骨架`,
          state,
        })
      }
      for (const gKey of starter.genres) {
        const preset = genrePresets[gKey]
        const safeTitle = preset.starterConceptTitle
        const filePath = `entities/concepts/${safeTitle}.md`
        if (!files[filePath]) {
          files[filePath] = cardText('concept', safeTitle, `concept-${gKey}-01`, preset.starterConceptBody, 'ch-001', {
            summary: `${preset.label}核心设定卡`,
          })
        }
      }
    }

    // 4. Discipline-specific source/proposition cards (academic / hybrid)
    if (mode !== 'novel' && starter.disciplines?.length) {
      for (const dKey of starter.disciplines) {
        const disc = academicDisciplines[dKey]
        const filePath = `sources/${disc.sourceTitle}.md`
        if (!files[filePath]) {
          files[filePath] = cardText('proposition', disc.sourceTitle, `prop-${dKey}-01`, disc.sourceBody, 'ch-001', {
            summary: `${disc.label}模板卡片`,
          })
        }
      }
      if (mode === 'hybrid' && !files['results/metrics.json']) {
        files['results/metrics.json'] = JSON.stringify({ baseline_param: 1.0 }, null, 2) + '\n'
      }
    }
  }

  // 5. Optional free-text brief notes
  for (const { title, file, body } of prepareBookBrief(template, brief ?? starter?.brief, starter?.creativeMode === 'hybrid')) {
    if (file === 'book/style_guide.md') {
      files[file] += `\n## ${title}\n\n${body}\n`
    } else {
      const kind = file.startsWith('sources/') ? 'proposition' : 'concept'
      files[file] = cardText(kind, title, kind + '-01', body, 'ch-001')
    }
  }
}

export function validBookName(title: string) {
  return title.length <= 100 && !resemblesCredential(title) && isValidImportTitle(title) && !/[\u007f\u202a-\u202e\u2066-\u2069]/.test(title)
}

/** Check an explicitly chosen shelf without creating it. Presets can have
 * missing leaf directories, but cannot move into a different book or silently
 * fall back to the internal disk after a removable volume disconnects. */
export function resolveBookshelf(folder: string): string {
  if (!path.isAbsolute(folder) || /^[\\/]{2}/.test(folder) || /[\x00-\x1f]/.test(folder))
    throw new Error('请选取普通的本机书柜目录。')
  let parent = path.resolve(folder)
  while (!fs.lstatSync(parent, { throwIfNoEntry: false })) {
    const next = path.dirname(parent)
    if (next === parent || (process.platform === 'darwin' && next === '/Volumes')) throw new Error('未找到书柜所在磁盘。')
    parent = next
  }
  if (!fs.lstatSync(parent).isDirectory()) throw new Error('请选普通的本机文件夹作为书柜。')
  const real = fs.realpathSync(parent)
  for (let dir = real; ; dir = path.dirname(dir)) {
    if (isBookRootDir(dir)) throw new Error('所选位置已在书稿内。请另选书柜目录。')
    if (path.dirname(dir) === dir) break
  }
  return path.resolve(real, path.relative(parent, folder))
}

export function bookDestination(folder: string, title: string, useChild: boolean): string {
  if (!validBookName(title)) throw new Error('请换一个可以用作文件夹名的书名。')
  const base = resolveBookshelf(folder)
  if (!useChild && fs.readdirSync(base).length === 0) return base
  const target = path.join(base, title)
  if (fs.lstatSync(target, { throwIfNoEntry: false })) throw new Error('书柜中已有同名文件或目录。请另取书名。')
  return target
}

function prepareFolder(root: string, folder: string) {
  if (!isBookRootDir(root)) throw new Error('请先选择书稿。')
  const base = fs.realpathSync(root)
  let dir = base
  for (const segment of folder.split('/')) {
    dir = path.join(dir, segment)
    if (!fs.lstatSync(dir, { throwIfNoEntry: false })) fs.mkdirSync(dir)
    if (!fs.lstatSync(dir).isDirectory() || path.relative(dir, fs.realpathSync(dir)) !== '') {
      throw new Error('目标目录含链接或不是普通文件夹，未写入。')
    }
  }
  return dir
}

function writeNewFile(root: string, folder: string, name: string, data: string | Buffer) {
  const dir = prepareFolder(root, folder)
  const file = path.join(dir, name)
  if (fs.lstatSync(file, { throwIfNoEntry: false })) throw new Error('已有同名文件，请另取名称。')
  fs.writeFileSync(file, data, { flag: 'wx' })
  return file
}

export function createBookCard(root: string, kind: CardKind, title: string, chapter?: string) {
  if (!Object.hasOwn(cardKinds, kind) || !validBookName(title)) throw new Error('请检查卡片名称和类别。')
  return writeNewFile(root, cardKinds[kind].folder, title + '.md', cardText(kind, title, kind + '-' + randomUUID(), '', chapter))
}

export function writeImportedTavernCards(root: string, cards: readonly TavernImportedCard[], world?: { firstChapter: string }): string[] {
  if (cards.length > 61 || cards.some(c => (c.kind !== 'character' && c.kind !== 'concept') ||
      resemblesCredential(JSON.stringify(c)))) throw new Error('卡片数量、类型或内容不符合要求，未写入。')
  // Resolve every destination before writing. Recheck on creation with wx to
  // protect against another editor adding a file during import.
  const reserved = new Set<string>()
  const planned = cards.map(card => {
    const folder = world ? 'world' : cardKinds[card.kind].folder
    const dir = prepareFolder(root, folder)
    const baseName = validBookName(card.name) ? card.name : '导入卡片'
    let candidate = baseName
    for (let suffix = 1; ; suffix++) {
      const target = path.join(dir, candidate + '.md')
      const key = target.normalize('NFC').toLowerCase()
      if (!reserved.has(key) && !fs.lstatSync(target, { throwIfNoEntry: false })) {
        reserved.add(key)
        break
      }
      if (suffix > 999) throw new Error('同名卡片过多，请先核对已有设定。')
      candidate = baseName.slice(0, 90) + '-导入' + suffix
    }
    const content = cardText(card.kind, candidate, `${card.kind}-${randomUUID()}`, card.body, world?.firstChapter ?? 'ch-001', {
      aliases: card.aliases,
      summary: card.summary,
      state: card.state,
    })
    return { folder, candidate, content }
  })
  const created: string[] = []
  try {
    for (const { folder, candidate, content } of planned) {
      created.push(writeNewFile(root, folder, candidate + '.md', content))
    }
  } catch (error) {
    if (created.length) throw new Error('已写入 ' + created.length + ' 张卡片，后续写入失败。请先核对已导入的卡片。')
    throw error
  }
  return created
}

export function importExperimentResult(root: string, source: string): string {
  const stat = fs.lstatSync(source)
  const name = path.basename(source)
  if (!stat.isFile() || !validBookName(name) || !/\.(?:json|ya?ml|csv)$/i.test(name)) {
    throw new Error('请选择普通的 JSON、CSV 或 YAML 结果文件。')
  }
  if (stat.size > 1024 * 1024) throw new Error('结果超过 1 MB，请先导出所需的指标。')
  const bytes = fs.readFileSync(source)
  validateExperiment(name, bytes)
  return writeNewFile(root, 'results', name, bytes)
}

export function validateExperiment(name: string, bytes: Buffer) {
  const text = bytes.toString('utf8')
  const metrics = readStandaloneMetrics(name, text)
  if (resemblesCredential(text) || (metrics && Object.entries(metrics).some(([k, v]) =>
    /(?:^|[_-])(?:api[_-]?key|access[_-]?token|private[_-]?key|client[_-]?secret|password|authorization|密钥|密码)$/i.test(k) ||
    resemblesCredential(k) || resemblesCredential(String(v))))) {
    throw new Error('结果中可能含有密钥。请只导出所需的实验指标。')
  }
  if (!metrics || !Object.keys(metrics).length || Object.keys(metrics).length > 500) {
    throw new Error('请只保留 1 至 500 项不重名的顶层数字或文本指标，保存为 UTF-8。CSV 请使用 metric,value 两列。')
  }
}
