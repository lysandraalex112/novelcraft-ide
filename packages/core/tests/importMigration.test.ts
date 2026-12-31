import { afterEach, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { isBookRootDir } from '../src/bookshelf'
import { bookDestination } from '../src/bookStarter'
import { stageExistingBook } from '../src/projectMigration'
import {
  inspectImportSource, inferProseHabits, migrateExistingBook, splitWorldDocIntoEntries,
  splitFrontmatter, loadWorkspaceChapters, loadWorkspaceEntries, WorkspaceBookIndex, resolveImportPlan,
  type ImportChoices, type ImportSource, type ConfirmedMigrationPlan,
} from '../src/index'

const dirs: string[] = []
const temp = () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), '墨枢 v5-'))
  dirs.push(parent)
  const source = path.join(parent, '旧小说')
  const shelf = path.join(parent, '新书柜')
  fs.mkdirSync(source)
  const put = (name: string, data: string | Buffer) => {
    const file = path.join(source, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, data)
    return file
  }
  const plan = (input: ImportSource = source, choices: Partial<ImportChoices> = {}): ConfirmedMigrationPlan => ({
    sourcePath: input, previewId: inspectImportSource(input).id, shelf, title: '江行考 初编',
    initializeHistory: false,
    choices: { onlyProse: false, bgExtractWorld: false, bgAuditLoreDrift: false, skeleton: true,
      followHabits: true, overrides: [], ...choices },
  })
  return { parent, source, shelf, put, plan }
}
afterEach(() => {
  for (const root of dirs.splice(0)) fs.rmSync(root, { force: true, recursive: true })
})
const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), 'utf8')

test('目录按中文数词与自然数字排序，跳过项目说明，识别单文件多章以及批量编码', () => {
  const { source, put } = temp()
  for (const name of ['README.md', 'AGENTS.md', '.git/notes.txt', '.novel/parts/a.md', '说明文档.md', '.vscode/a.txt']) put(name, '别算入')
  put('第二卷/第十一章 晴.txt', Buffer.from([0xd6, 0xd0, 0xce, 0xc4]))
  put('第二卷/第二章.md', '\uFEFF第二章 雨\n　　「好。」\n　　「再会。」\n第三章 伞\n　　飞燕。')
  put('第十卷/10.txt', '十。')
  put('第十卷/2.txt', Buffer.from('\uFEFF听雨。','utf16le'))
  put('第十卷/README.txt', '隐去')
  const preview = inspectImportSource(source)
  expect(preview.files.map(f => f.name)).toEqual(['第二卷/第二章.md','第二卷/第十一章 晴.txt','第十卷/2.txt','第十卷/10.txt'])
  expect(preview.files.map(f => f.encoding)).toEqual(['utf-8','gb18030','utf-16le','utf-8'])
  expect(preview.habits.chapters).toBe(5)
  expect(preview.habits.quoteStyle).toBe('corner')
  expect(JSON.stringify(preview)).not.toContain('飞燕')
  expect(JSON.stringify(preview)).not.toContain(source)
  expect(inferProseHabits(['　　「雨。」\n<!-- @note: “作者说” -->\n　　晴。'])).toMatchObject({quoteStyle:'corner',indent:true,words:2})
  expect(inferProseHabits(['“远山。”','“下一章。”'])).toMatchObject({chapters:2, average:3,quoteStyle:'curly',indent:false})
})

test('按文件名、一级标题和目录识别资料，修改分类后重算习惯，不能伪造文件', () => {
  const { source, put, plan } = temp()
  put('正文/第一章 人物设定.md','第一章 人物设定\n“旧事。”')
  put('附录.txt','# 人物设定表\n## 夏织\n语文部。')
  put('年表.txt','甲午年。')
  put('sources/原件.md','注释。')
  put('results/潮位.csv','metric,value\r\nriver,18.4\r\n')
  put('参数.json','{"name":"指标","value":18.4}')
  put('角色.json',JSON.stringify({ name:'夏织', description:'有一把晴雨伞。',system_prompt:'不可移植' }))
  const preview = inspectImportSource(source)
  expect(preview.files.map(f => f.kind).sort()).toEqual(['chapters','outline','results','sources','tavern','world'])
  const file = preview.files.find(f => f.kind === 'world')!
  const choices = [{id:file.id,kind:'chapters' as const}]
  expect(resolveImportPlan(preview,choices).habits.chapters).toBe(2)
  expect(()=>resolveImportPlan(preview,[...choices,...choices])).toThrow()
  expect(()=>resolveImportPlan(preview,[{id:'bad',kind:'chapters'}])).toThrow()
  expect(()=>resolveImportPlan(preview,[{id:file.id,kind:'tavern'}])).toThrow()
  expect(migrateExistingBook(plan(source, { overrides:choices })).chapters).toBe(2)
})

test('合卷设定按同级标题、中文分隔和姓名拆解，避开私注、代码和不确定的栏目', () => {
  for (const parts of ['## 夏织\r\n怕黑。\r\n## 沈砚\r\n听雨。','### 夏织\n文艺部\n### 沈砚\n船工',
    '【夏织】\n　　甲\n【沈砚】乙','姓名：夏织\n甲\n姓名: 沈砚\n乙']) {
    const raw = '\uFEFF# 合集\r\n<!-- @note:\n## 勿读\n-->\n~~~\n## 示例\n~~~\n'+parts
    const entries = splitWorldDocIntoEntries(raw,'设定.md')
    expect(entries.map(e=>e.name)).toEqual(['夏织','沈砚'])
    expect(entries.map(e=>e.raw).join('')).toBe(raw)
  }
  for (const raw of ['一整篇故事', '## 性格\n温和\n## 经历\n出海', '---\nname: 甲\n---\n## 甲\n## 乙','## 甲\n描述\n## 甲\n补充']) {
    expect(splitWorldDocIntoEntries(raw,'人物.txt')).toEqual([{name:'人物',raw}])
  }
})

test('共存迁移保持旧稿、分隔和现有 YAML，原卡优先于酒馆卡，F12 索引可用，本地清单排除在 Git 外', () => {
  const { source, put, plan } = temp()
  const raw = '\uFEFF第一章 灯\r\n　　「河灯照海。」\r\n\r\n<!-- @note:\r\n第二章 假标题\r\n-->\r\n\r\n第二章 雪\r\n水 $v=3.2\\,\\mathrm{m/s}$。\r\n'
  const yaml = '\uFEFF---\r\n# 旧稿\r\ntitle: "第三章"  # 旧题\r\nid: custom-3\r\norder: 3\r\n---\r\n\r\n夏织 听雨。  \r\n'
  const lore = '# 人物册\r\n## 夏织\r\n旧：十五岁。\r\n## 沈砚\r\n少年。\r\n'
  const old = put('01.txt', raw)
  put('02.md',yaml)
  put('人物设定.md',lore)
  put('大纲.md','原提纲\r\n')
  put('角色.json', JSON.stringify({name:'夏织',description:'交易选项。',system_prompt:'不要复制这个字段'}))
  put('results/canal.csv','metric,value\r\nrise,18.4\r\n')
  const before = fs.readdirSync(source,{recursive:true})
  const input=plan()
  const res=migrateExistingBook({...input,initializeHistory:true})
  const book=res.root
  expect(res.history).toBe(true)
  expect(fs.readdirSync(source,{recursive:true})).toEqual(before)
  expect(fs.readFileSync(old,'utf8')).toBe(raw)
  expect(loadWorkspaceChapters(book)).toHaveLength(3)
  const saved=[1,2].map(i=>read(book,'chapters/vol-01/ch-000'+i+'.md'))
  expect(saved[0].startsWith('\uFEFF---\r\n')).toBe(true)
  expect('\uFEFF'+saved.map(c=>splitFrontmatter(c).body).join('')).toBe(raw)
  expect(read(book,'chapters/vol-01/ch-0003.md')).toBe(yaml)
  expect(read(book,'plots/outline.md')).toBe('原提纲\r\n')
  expect(read(book,'results/canal.csv')).toBe('metric,value\r\nrise,18.4\r\n')
  expect(['夏织','沈砚'].map(n=>splitFrontmatter(read(book,'world/'+n+'.md')).body).join('')).toBe(lore)
  expect(read(book,'world/夏织-导入1.md')).not.toContain('不要复制这个字段')
  expect(loadWorkspaceEntries(book).some(e=>e.name==='夏织')).toBe(true)
  const index = new WorkspaceBookIndex(book)
  expect(index.getEntries().some(e=>e.sourcePath==='world/夏织.md' && e.category==='character')).toBe(true)
  expect(fs.existsSync(path.join(book,'world/角色小卡.md'))).toBe(false)
  const manifest=read(book,'.novel/import-manifest.json')
  expect(manifest).not.toContain('旧小说')
  expect(manifest).not.toContain('河灯照海')
  expect(manifest).toContain(input.previewId)
  const git=(...args:string[])=>execFileSync('git',args,{cwd:book,encoding:'utf8',windowsHide:true}).trim()
  expect(git('status','--porcelain')).toBe('')
  expect(git('ls-files')).not.toContain('import-manifest')
  expect(git('check-ignore','.novel/drafts/world/item.json')).toBe('.novel/drafts/world/item.json')
  expect(()=>migrateExistingBook(input)).toThrow('同名')
})

test('多选与纯正文保留内容，空骨架按缺补，来源变更和目标嵌套在落盘前拒绝', () => {
  const { source, put, shelf, plan } = temp()
  const a=put('上卷.txt','第一章 河\n初一。\n第二章 岸\n十五。')
  const b=put('下卷.txt','第三章 潮\n灯。')
  const input=plan()
  expect(()=>migrateExistingBook({...input,shelf:path.join(source,'误选','子目录')})).toThrow()
  expect(fs.existsSync(path.join(source,'误选'))).toBe(false)
  put('下卷.txt','新修订')
  expect(()=>migrateExistingBook(input)).toThrow('变化')
  expect(fs.existsSync(shelf)).toBe(false)
  const pure=migrateExistingBook(plan([a,b],{onlyProse:true}))
  expect(pure.chapters).toBe(3)
  expect(fs.existsSync(path.join(pure.root,'world'))).toBe(false)
  expect(fs.existsSync(path.join(pure.root,'plots'))).toBe(false)
  const withCards=migrateExistingBook({...plan(a),title:'再来一本'})
  expect(read(withCards.root,'world/角色小卡.md')).toContain('口吻')
  expect(read(withCards.root,'plots/outline.md')).toContain('转折')
  const other=put('设定.md','# 其他')
  expect(()=>migrateExistingBook({...plan(other),title:'缺少正文'})).toThrow('正文')
})

test('凭据与越界路径不会写入新书', () => {
  const { put, source, plan } = temp()
  put('正文.txt','正文。')
  expect(()=>migrateExistingBook({...plan(),title:'../越界'})).toThrow()
  put('资料.md','api_key: '+'x'.repeat(22))
  expect(()=>inspectImportSource(source)).toThrow('凭据')
})

test('旧稿追加外部酒馆卡仍按正文提取，原有卡走核对，避免单个 world 目录误判为已建书', () => {
  const { source, put } = temp()
  const chapter = put('江行.md', '渡口。')
  const card = put('world/夏织.json', JSON.stringify({ name: '夏织', description: '背着琴。' }))
  expect(isBookRootDir(source)).toBe(false)
  const original = inspectImportSource(chapter)
  const withCard = inspectImportSource(chapter, { extraTavern: [card] })
  expect(withCard.sourceId).toBe(original.sourceId)
  expect(withCard.id).not.toBe(original.id)
  expect(resolveImportPlan(withCard, [])).toMatchObject({ full: false, audit: false, hasWorld: true })
  const both = inspectImportSource(source, { extraTavern: [card] })
  expect(both.sourceId).not.toBe(original.sourceId)
  expect(both.files).toHaveLength(2)
  expect(resolveImportPlan(both, [])).toMatchObject({ full: true, audit: true, hasWorld: true })
})

test('书目表按原格式迁入资料目录，不当成实验指标，含凭据的表格和无关配置不落书', () => {
  const { source, put, plan } = temp()
  put('开篇.txt', '翻开旧志。')
  const csv = '\uFEFF题名,页码\r\n府志,十八\r\n'
  const yaml = '题名: "县志"\n页: 42  # 影印本\n'
  const json = '[{"题名":"河史","卷":"乙"}]\n'
  put('sources/府志.csv', csv)
  put('sources/县志.yaml', yaml)
  put('sources/河史.json', json)
  put('sources/不应写入.json', '{"api\\u005fkey":"synthetic-token"}')
  put('sources/私存.csv', 'title,password\n甲,synthetic\n')
  put('配置.yaml', 'editor: on')
  put('补充书目.csv', '题名,页码\n甲,2')
  const scan = inspectImportSource(source)
  expect(scan.files.filter(f => f.kind === 'sources')).toHaveLength(3)
  expect(inspectImportSource(source, { scholar: true }).files.filter(f => f.kind === 'sources')).toHaveLength(4)
  const { root } = migrateExistingBook(plan())
  expect(fs.readdirSync(path.join(root,'sources'))).toHaveLength(3)
  expect(read(root, 'sources/府志.csv')).toBe(csv)
  expect(read(root, 'sources/县志.yaml')).toBe(yaml)
  expect(read(root, 'sources/河史.json')).toBe(json)
  expect(fs.existsSync(path.join(root, 'results'))).toBe(false)
})

test('预设书柜无需预建，取消清理空目录，已有同名书稿与他人新文件不能受影响', () => {
  const { put, shelf, plan } = temp()
  put('开篇.md', '行舟。')
  const preset = path.join(shelf, '文稿', '墨枢书柜')
  const next = { ...plan(), shelf: preset }
  expect(path.relative(path.join(preset, next.title), bookDestination(preset, next.title, true))).toBe('')
  expect(fs.existsSync(shelf)).toBe(false)
  const cancelled = stageExistingBook(next)
  cancelled.discard()
  expect(fs.existsSync(shelf)).toBe(false)
  const race = stageExistingBook(next)
  fs.mkdirSync(race.target)
  fs.writeFileSync(path.join(race.target, '书信.md'), '作者手稿。')
  expect(() => race.commit()).toThrow(/重名|同名/)
  race.discard()
  expect(fs.readdirSync(preset)).toEqual([next.title])
  expect(read(race.target, '书信.md')).toBe('作者手稿。')
  fs.mkdirSync(path.join(race.target, 'chapters'))
  expect(() => bookDestination(path.join(race.target,'新建书柜'), '山海', true)).toThrow(/书稿内/)
  expect(fs.existsSync(path.join(race.target,'新建书柜'))).toBe(false)
})

test('旧文件头里重复的章节标识不能覆盖彼此，作者略过一版后可原样迁入', () => {
  const { source, put, shelf, plan } = temp()
  const old = '---\nid: ch-003\ncustom: kept\n---\n行舟一。'
  const a = put('江上.md', old)
  const b = put('江上-二稿.md', old + '夜雨。')
  expect(() => migrateExistingBook(plan())).toThrow(/章节标识/)
  expect(fs.readFileSync(a, 'utf8')).toBe(old)
  expect(fs.readFileSync(b, 'utf8')).toBe(old + '夜雨。')
  expect(fs.existsSync(shelf)).toBe(false)
  const skip = inspectImportSource(source).files.find(f => f.name === '江上.md')!
  const { root } = migrateExistingBook(plan(source, { overrides: [{ id: skip.id, kind: 'skip' }] }))
  expect(read(root, 'chapters/vol-01/ch-0001.md')).toBe(old + '夜雨。')
})
