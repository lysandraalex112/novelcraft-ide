import { expect, test } from 'bun:test'
import { buildRevisionTaskMarkdown, assembleContextPack, chapterFromText, entryFromText, estimateTokens, foreshadowingFromText } from '../src'

const chapter = chapterFromText('苏晴手握玉简。', 'ch-003')
const past = chapterFromText('桥下。<!-- @note: 结局机密 -->', 'ch-001')
const future = chapterFromText('未来正文。', 'ch-100')
const allChapters = [past, chapter, future]

test('上下文从直接命中、关联与前情中排除未来和未定时点的信息', () => {
  const entries = [
    entryFromText('---\nname: 苏晴\ntype: character\n---\n百章后成为宗主。', 'su'),
    ...foreshadowingFromText('items:\n  - title: 玉简\n    plantedChapter: ch-100\n    description: 未来真相\n  - title: 暗门\n    plantedChapter: ch-001\n    description: 已知线索'),
  ]
  const pack = assembleContextPack({ chapter, allChapters, entries })
  expect(pack.markdown).toContain('已知线索')
  expect(pack.markdown).toContain('苏晴')
  expect(pack.markdown).not.toMatch(/未来|宗主|机密|玉简/)
  const ambiguous = assembleContextPack({ chapter, allChapters: [past, past, chapter], entries })
  expect(ambiguous.markdown).not.toContain('已知线索')
})

test('预算包含标题和分隔符，无法装入完整段落时返回中文提示', () => {
  for (const budgetTokens of [0, 10, 100, 6000]) {
    const p = assembleContextPack({ chapter, allChapters, entries: [], styleGuide: '写作要求'.repeat(250), budgetTokens })
    expect(estimateTokens(p.markdown)).toBeLessThanOrEqual(budgetTokens)
    expect(p.totalTokens).toBe(estimateTokens(p.markdown))
    if (budgetTokens <= 100) expect(p.warning).toContain('预算')
    else expect(p.warning).toBeUndefined()
  }
})

test('选区批注只随原文出现一次，未选中的批注不写入工单，已生效的设定可见', () => {
  const first = '苏晴来了。<!-- @note: 调整语气 -->'
  const ch = chapterFromText(first + '\n\n雨落。<!-- @note: 结局秘密 -->', 'ch-003')
  const entries = [entryFromText('---\nname: 苏晴\ntype: character\navailableFromChapter: ch-001\n---\n外门执事。','su')]
  const text = buildRevisionTaskMarkdown({ heading: '断桥', chapter: ch, sourceText: first, instruction: '润色', entries, allChapters })
  expect(text).toContain('外门执事')
  expect(text).not.toContain('结局秘密')
  expect(text.split('调整语气')).toHaveLength(2)
})

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {
  createManagedRevisionTask, recordRevisionTaskResult, withdrawRevisionTask, checkRevisionTask,
  readRevisionTaskRecord, updateRevisionTaskStatus, listRevisionTaskRecords,
} from '../src'
test('A4 同段重复句只允许第二处且全文与段落必须一致', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'nc-a4-'))
  try {
    const originalRaw = '---\n# 保留\nid: c\n---\n灯灭了。灯灭了。'
    const sourcePath = 'c.md'
    fs.writeFileSync(path.join(root,sourcePath),originalRaw)
    const {record} = createManagedRevisionTask(root,{sourcePath,chapterId:'c',chapterTitle:'夜',originalRaw,baseParagraphs:['灯灭了。灯灭了。'],line:0,fromOffset:4,toOffset:8,selectionText:'灯灭了。',instruction:'改',markdown:'改'})
    const submit = (line:string,resultRaw?:string) => recordRevisionTaskResult(root,{taskId:record.id,receiptSource:'mcp',resultParagraphs:[line],resultRaw}).ok
    expect(submit('灯灭了。风起了。')).toBe(true)
    expect(submit('风起了。灯灭了。')).toBe(false)
    expect(submit('灯灭了。风起了。',originalRaw)).toBe(false)
    expect(submit('灯灭了。风起了。',originalRaw.replace('保留','改').replace(/灯灭了。$/,'风起了。'))).toBe(false)
    expect(fs.readFileSync(path.join(root,sourcePath),'utf8')).toBe(originalRaw)
  } finally { fs.rmSync(root,{recursive:true,force:true}) }
})

test('核对工单内容、版本和撤回标记，迟到写入与自配回执不会混入本章', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'nc-revoke-'))
  try {
    fs.mkdirSync(path.join(root,'chapters'))
    const sourcePath = 'chapters/夜.md'
    const originalRaw = '\uFEFF---\r\nid: c\r\n---\r\n灯灭了。\r\n'
    fs.writeFileSync(path.join(root,sourcePath),originalRaw)
    const task = (markdown:string, isolated = false) => createManagedRevisionTask(root,{
      sourcePath, chapterId:'c', chapterTitle:'夜', originalRaw, baseParagraphs:['灯灭了。'],
      line:0, fromOffset:0, toOffset:4, selectionText:'灯灭了。', instruction:'改', markdown, isolated,
    }).record
    const { id, taskPath } = task('先改')
    const submit = (taskId:string, line:string) =>
      recordRevisionTaskResult(root,{taskId, receiptSource:'mcp', resultParagraphs:[line]})
    const check = () => checkRevisionTask(root, id, sourcePath).ok
    const published = path.join(root,taskPath)
    const meta = path.join(path.dirname(published),'meta.json')
    const originalTicket = fs.readFileSync(published,'utf8')
    expect(check()).toBe(true)
    fs.appendFileSync(published,'改动了工单')
    expect(check()).toBe(false)
    expect(submit(id,'灯亮了。').ok).toBe(false)
    fs.writeFileSync(published,originalTicket)
    const receipt = submit(id,'灯亮了。').record!
    expect(withdrawRevisionTask(root,id,'')).toBe(false)
    const latest = submit(id,'灯燃了。').record!
    expect(withdrawRevisionTask(root,id,receipt.receiptVersion!)).toBe(false)
    const old = fs.readFileSync(meta)
    const other = task('新一份')
    const active = path.join(root,'.novel/tasks/active-task.md')
    expect(withdrawRevisionTask(root,id,latest.receiptVersion!)).toBe(true)
    expect(fs.readFileSync(active,'utf8')).toContain('新一份')
    expect(fs.readFileSync(published,'utf8')).not.toContain('先改')
    fs.writeFileSync(meta,old) // 其他进程迟到的旧记录不能重开候选
    expect(readRevisionTaskRecord(root,id)).toMatchObject({status:'withdrawn',command:''})
    expect(readRevisionTaskRecord(root,id)?.resultParagraphs).toBeUndefined()
    expect(submit(id,'重交。').ok).toBe(false)
    expect(updateRevisionTaskStatus(root,id,'completed')).toBeNull()
    const otherReceipt = submit(other.id,'灯亮了。').record!
    expect(updateRevisionTaskStatus(root,other.id,'completed',{},otherReceipt.receiptVersion)?.status).toBe('completed')
    expect(withdrawRevisionTask(root,other.id,otherReceipt.receiptVersion!)).toBe(false)
    const isolated = task('私用',true)
    expect(withdrawRevisionTask(root,isolated.id,'')).toBe(false)
    expect(submit(isolated.id,'不可替换。').ok).toBe(false)
    expect(fs.readFileSync(active,'utf8')).not.toContain('私用')
    expect(fs.readFileSync(path.join(root,sourcePath),'utf8')).toBe(originalRaw)
    fs.writeFileSync(meta,JSON.stringify({...JSON.parse(old.toString()),createdAt:null,proposals:[{why:false}]}))
    expect(listRevisionTaskRecords(root).map(t=>t.id)).not.toContain(id)
  } finally { fs.rmSync(root,{recursive:true,force:true}) }
})
