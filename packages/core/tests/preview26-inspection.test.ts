import { expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  initNovelProject, inspectChapterSilently, inspectParagraphSilently, loadLexiconConfig, parseTavernAsset, writeImportedTavernCards,
  listChapterSnapshots, readSnapshotContent, saveChapterSnapshot, type Diagnostic,
} from '../src/index'
import { academicDisciplines, genrePresets, disciplineKeys } from '../../shared/authorPresets'
import { isSetupRequest, newAuthorDefaults } from '../../shared/authorProfile'

const inspect = (s: string, autoPunctuation = true) => inspectParagraphSilently([], [s], {
  checks: ['punctuation'], quoteStyle: 'corner', autoPunctuation,
})

test('排印候选只动正文，保留混排链接、代码、引文与不同定界符的公式', () => {
  const inline = [
    '[字...](./a--(b)...md "注--释")', '![图--](图...png)', '[[甲...|乙--]]',
    '[@a--1, pp. 2...4]', '\x60\x60foo\x60...--bar\x60\x60', '$x--y...$',
    '$$X--...$$', '\\(a...--b\\)', '\\[x...--y\\]', 'https://x.test/a--b...',
    'foo--bar', '--help', 'a...z', '1.42 eV',
  ].join('，')
  const issue = inspect('  “何事...”' + inline + '。--且慢。  ')
  expect(issue?.replacement).toBe('「何事……」' + inline + '。——且慢。')
  expect(issue?.fromOffset).toBe(2)
  expect(issue?.toOffset).toBe(2 + issue!.selectionText.length)
  expect(inspect('他道：“这里还有‘字’...”', false)?.replacement).toBe('他道：「这里还有『字』...」')
  expect(inspect('他说：“第一句。”再说：“第二句。')).toBeUndefined()
  expect(inspect('他说：...稍后--再谈。', false)).toBeUndefined()
  for (const s of ['甲：$公式...未闭', '甲：[未闭合...', '甲：\x60代码...', '[书目]: ./论文...md', '# 标题...']) {
    expect(inspect(s)).toBeUndefined()
  }
})

test('跨段注释、未闭私注、代码块和公式块均不产生校对；一次改多段只检查改动', () => {
  const after = ['开场...', '<!-- @note: 私...', '秘... -->', '~~~~txt', '有人说...', '~~~', '仍是代码...', '~~~~',
    '$$', '变量...', '$$', '中间没变...', '结尾...', '<!-- @note: 留白', '隐...']
  const before = after.map((s,i) => i === 11 ? s : '旧段')
  expect(inspectChapterSilently(before, after, { checks: ['punctuation'] }).map(x => x.line)).toEqual([0, 12])
  expect(inspectChapterSilently(after, after, { checks: ['punctuation'] })).toEqual([])
  expect(inspectParagraphSilently(before, after, { checks: ['punctuation'] })).toBeUndefined()
  expect(inspectChapterSilently([], ['甲说：\x60毫无疑问\x60'], { checks: ['cliche'], cliches: ['毫无疑问'] })).toEqual([])
})

test('按项筛选已有时间线、伏笔、词库与实盘漂移诊断，不把诊断当成替换正文的命令', () => {
  const after = ['毫无疑问，旧事已了。', '据 [@experiment#18]，测得 5 kg。', '<!-- @note: 私注 -->']
  const diag = (kind: Diagnostic['kind'], line: number, id: string = kind): Diagnostic => ({
    id, kind, line, start: 0, end: 4, title: '请核对', excerpt: '片段', severity: 'warning', message: '检查', replacement:'不采纳',
  })
  const diagnostics = [diag('banned',0),diag('conflict',0),diag('timeline',0,'timeline-overdue-1'),
    diag('drift',1),diag('repetition',0),diag('cliche',2)]
  const result = inspectChapterSilently([],after,{
    checks: ['cliche','timeline','foreshadow','dataDrift'], diagnostics,
  })
  expect(result.map(i=>i.kind)).toEqual(['cliche','timeline','foreshadow','dataDrift'])
  expect(result.every(i=>!i.replacement)).toBe(true)
  expect(inspectChapterSilently([],after,{ checks:['timeline'], diagnostics }).map(i=>i.kind)).toEqual(['timeline'])
  expect(inspectChapterSilently([],after,{ checks:[], diagnostics })).toEqual([])
})

test('建书提纲单独授权，非法类型和额外字段均遭拒绝', () => {
  const event = { type:'setupCreateBook', defaults:newAuthorDefaults('focus'), title:'渡口', revision:'initial' }
  expect(isSetupRequest(event)).toBe(true)
  for (const includeBrief of [false,true]) expect(isSetupRequest({ ...event, includeBrief })).toBe(true)
  for (const includeBrief of [1,'true',{},null]) expect(isSetupRequest({ ...event, includeBrief })).toBe(false)
  expect(isSetupRequest({ ...event, includeBrief:true, basePath:'x' })).toBe(false)
})

test('混合开篇保留第四个题材和学科，也能只保存本地快照，按字节读回', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-26-book-'))
  try {
    const genres = ['xianxia','hardScifi','mystery','historical'] as const
    const result = initNovelProject(root, '新书', { template:'novel', initializeHistory:false,
      brief:{ style:'语感', role:'试词', world:'设定', study:'测定方法' },
      starter:{ creativeMode:'hybrid', genres, disciplines:disciplineKeys } })
    expect(result.history).toBe(false)
    expect(fs.existsSync(path.join(root,'.git'))).toBe(false)
    expect(fs.readFileSync(path.join(root,'sources/研究问题.md'),'utf8')).toContain('测定方法')
    for (const g of genres) expect(fs.existsSync(path.join(root,'entities/concepts',genrePresets[g].starterConceptTitle+'.md'))).toBe(true)
    for (const d of disciplineKeys) expect(fs.existsSync(path.join(root,'sources',academicDisciplines[d].sourceTitle+'.md'))).toBe(true)
    const raw = '---\r\ntitle: "江"\r\n---\r\n\r\n风  起 \\[a...\\]\r\n'
    const snapshot = saveChapterSnapshot(root,'ch-001',raw,'manual',undefined,undefined,false)
    expect(snapshot.ref.startsWith('file:')).toBe(true)
    expect(listChapterSnapshots(root,'ch-001').some(s=>s.ref === snapshot.ref)).toBe(true)
    expect(readSnapshotContent(root,snapshot.ref)).toBe(raw)
  } finally { fs.rmSync(root, { recursive:true,force:true }) }
})

test('空词库和明确关闭有区别，旧书继续沿用内置词表，自定义词条单独生效', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-26-lexicon-'))
  try {
    expect(loadLexiconConfig(root).aiCliches).toBeUndefined()
    initNovelProject(root, '江声', { initializeHistory:false, starter:{ antiAi:'off', creativeMode:'hybrid',
      disciplines:[], academicStrictness:'strict' } })
    expect(loadLexiconConfig(root).aiCliches).toEqual([])
    expect(fs.readFileSync(path.join(root,'book/style_guide.md'),'utf8')).toContain('量纲与来源')
    fs.appendFileSync(path.join(root,'.novel/lexicon/ai_cliches.txt'),'突然之间\n')
    expect(loadLexiconConfig(root).aiCliches).toEqual([{phrase:'突然之间'}])
  } finally { fs.rmSync(root, { recursive:true,force:true }) }
})

test('酒馆卡片保留长文本和特殊字符，拒绝损坏的编码、转义凭据与超量世界书', () => {
  const body = '旧渡口'.repeat(2000)
  const parse = (data: unknown) => parseTavernAsset('试写.json', Buffer.from(JSON.stringify(data)))
  const ok = parse({ name:'东$&', description:'{{char}}' + body })
  expect(ok.ok && ok.cards[0].body.includes('东$&' + body)).toBe(true)
  const bad = Buffer.concat([Buffer.from('{"name":"'), Buffer.from([0xff]), Buffer.from('"}')])
  expect(parseTavernAsset('错误.json',bad).ok).toBe(false)
  const escaped = '{"name":"甲","description":"\\u0073k-' + 'z'.repeat(32) + '"}'
  expect(parseTavernAsset('甲.json', Buffer.from(escaped)).ok).toBe(false)
  expect(parse({name:'甲', description:'字'.repeat(32001)}).ok).toBe(false)
  expect(parse({entries:Array.from({length:61},()=>({content:'文'}))}).ok).toBe(false)
  expect(parse({entries:[ ...Array.from({length:60},()=>({disable:true,content:'文'})),{ content:'可读' } ]}).ok).toBe(true)
})

test('一批同名酒馆卡片写入前先检查整批，超过 20 个也不覆盖旧卡', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-26-cards-'))
  try {
    initNovelProject(root,'江声',{initializeHistory:false})
    const card = { kind:'concept' as const, name:'渡口',aliases:[],summary:'',state:{},body:'旧稿' }
    const original = writeImportedTavernCards(root,[card])[0]
    expect(() => writeImportedTavernCards(root,[{...card,name:'新设定'}, {...card,body:'sk-'+'x'.repeat(25)}])).toThrow()
    expect(fs.existsSync(path.join(root,'entities/concepts/新设定.md'))).toBe(false)
    const batch = writeImportedTavernCards(root,Array.from({length:22},(_,i)=>({...card,body:String(i)})))
    expect(new Set(batch).size).toBe(22)
    expect(fs.readFileSync(original,'utf8')).toContain('旧稿')
    expect(fs.readFileSync(batch[21],'utf8')).toContain('渡口-导入22')
  } finally { fs.rmSync(root,{ recursive:true,force:true }) }
})
