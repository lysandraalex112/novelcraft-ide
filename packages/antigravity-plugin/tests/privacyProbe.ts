import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { isRecord } from '../../core/src/types'
import { chapterFromText } from '../../core/src/codec'
import { writeActiveWritingContext } from '../../core/src/agentBridge'
import { createManagedRevisionTask, prepareBackgroundStorage, readRevisionTaskRecord } from '../../core/src/taskStore'

type Runner = (name:'mcp-server'|'pre-edit-hook', input:string) => string

// Share one synthetic fixture between the TypeScript source tests and the
// installed Node bundle. Never report manuscript text, tool payloads or secrets.
export function checkPluginPrivacy(root:string, run:Runner) {
  assert(fs.readdirSync(root).length === 0, '需要空的临时书稿目录')
  const privateText = /密记[甲乙丙丁戊]|@note:|旁线姓名|后台专属要求/
  const parse = (line:string): unknown => {
    assert(!privateText.test(line), '检测到合成私注或异线词条')
    const value:unknown=JSON.parse(line)
    assert(!privateText.test(JSON.stringify(value)), '解码后检测到私注或异线词条')
    return value
  }
  for (const dir of ['chapters','entities','sources','results','.novel/lexicon'])
    fs.mkdirSync(path.join(root,dir), {recursive:true})
  const write = (file:string,text:string) => fs.writeFileSync(path.join(root,file),text)
  const chapterPath='chapters/02.md'
  const call = (items: Array<[string,Record<string,unknown>?]>) => {
    const input = items.map(([tool, args], id) => JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',
      params:{name:'novel_'+tool,arguments:{workspaceRoot:root,chapterPath,...args}}})).join('\n')+'\n'
    const replies = run('mcp-server',input).trim().split(/\r?\n/).map(parse)
    assert(replies.length === items.length, '工具返回条数不符')
    return items.map(([tool],id) => {
      const reply = replies.find(r=>isRecord(r) && r.id === id)
      assert(isRecord(reply) && isRecord(reply.result) && !reply.result.isError,tool)
      const content=reply.result.content
      assert(Array.isArray(content) && isRecord(content[0]) && typeof content[0].text==='string',tool)
      return content[0].text
    })
  }
  const hook = (hookEventName:'PreToolUse'|'PostToolUse') => parse(run('pre-edit-hook',JSON.stringify({
    hookEventName, workspacePaths:[root], cwd:root, result:'已写入',
    toolCall:{name:'edit_file',args:{Path:path.join(root,chapterPath)}},
  })))
  write('sources/ferry.md','---\nid: ferry\nname: 河渡\ntype: source\ndataFile: results/log.json\ndataKey: sec\nunit: 秒\n---\n河渡。<!-- @note: 密记戊 -->')
  write('results/log.json','{"sec":450}')
  write('.novel/lexicon/banned_words.txt','密记乙\n词例\n')
  write('entities/lan.md','---\nname: 蓝青\nid: lan\n---\n蓝青住在河边。')
  write('entities/other.md','---\nname: 旁线姓名\nid: side\nbranch: story/other\n---\n另一条线')
  write('chapters/01.md','---\ntitle: 北城\n---\n蓝青回头。<!-- @note: 后文\n\n密记甲 -->\n\n隔壁有灯。')
  write(chapterPath,'---\ntitle: 南城\n---\n蓝青走上石桥。<!-- @note: 密记丁 -->')
  call([['save_snapshot']])
  const before = hook('PreToolUse')
  assert(isRecord(before) && before.decision==='allow','改前钩子未正常返回')
  const raw='---\ntitle: 南城\n---\n蓝青走过石桥。<!-- @note: 密记乙 -->词例。\n\n河渡 301 秒 [@ferry]。<!-- @note: 密记丙 -->'
  write(chapterPath,raw)
  const after = hook('PostToolUse')
  assert(isRecord(after) && typeof after.overwriteResult==='string' && after.overwriteResult.includes('词例'),
    '改后钩子没有保留公开校对结果')
  const result=call([
    ['search_passages',{query:'密记'}],['query_entry',{query:'蓝青'}],
    ['query_entry',{query:'河渡'}],['lint_chapter'],['check_data_drift'],
    ['get_writing_context',{selectionText:'河渡'}],['chinese_diff'],['search_passages',{query:'隔壁'}],
  ])
  for (const payload of result) parse(payload)
  const hidden = parse(result[0])
  const publicHit = parse(result[7])
  assert(isRecord(hidden) && hidden.total===0 && isRecord(publicHit) && publicHit.total===1,'检索范围不符')
  assert(result[1].includes('走过石桥') && result[2].includes('河渡'),'词条原文缺失')
  assert(result[3].includes('词例') && result[5].includes('隔壁有灯') && result[6].includes('石桥'),
    '校对、材料或差异缺少公开内容')
  // A stale/forged active pointer or a known ID must not publish a background
  // preview to MCP, let it submit a reply or expose original.md as a chapter.
  const privateInstruction = '后台专属要求'
  const span = { line:0, fromOffset:0, toOffset:2, selectionText:'蓝青' }
  assert(prepareBackgroundStorage(root))
  const {record} = createManagedRevisionTask(root,{
    ...span, sourcePath:chapterPath, chapterId:'02', chapterTitle:'南城', originalRaw:raw,
    baseParagraphs:chapterFromText(raw,'02','\n',chapterPath).paragraphs, background:'local',
    markdown:privateInstruction, instruction:privateInstruction,
  })
  writeActiveWritingContext(root,{
    ...span, chapterPath, chapterId:record.chapterId, chapterTitle:record.chapterTitle,
    taskId:record.id, taskPath:record.taskPath, branch:record.branch,
  })
  const [active,check,submit] = call([
    ['get_active_writing_context'],['check_revision_task',{taskId:record.id}],
    ['submit_revision_result',{taskId:record.id,replacement:'蓝衣人'}],
  ]).map(parse)
  assert(isRecord(active) && active.found===false && isRecord(check) && check.ok===false &&
    isRecord(submit) && submit.ok===false,'后台工单暴露给订阅工具')
  assert(readRevisionTaskRecord(root,record.id)?.status==='generated','后台工单已被其他通道改变')
  const unreachable = parse(run('mcp-server',JSON.stringify({
    jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'novel_get_writing_context',arguments:{
      workspaceRoot:root,chapterPath:'.novel/tasks/records/'+record.id+'/original.md',selectionText:'蓝青',
    }},
  })+'\n'))
  assert(isRecord(unreachable) && isRecord(unreachable.result) && unreachable.result.isError===true,
    '不能把本地底稿当作公开章节')
  assert(fs.readFileSync(path.join(root,chapterPath),'utf8')===raw,'原稿发生变化')
  return { replies:result.length, blockedBackground:4, hooks:2, privateHits:0, publicHits:publicHit.total, chapterUnchanged:true }
}
