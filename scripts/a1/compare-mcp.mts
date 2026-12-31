/** Run the actual packaged MCP server in a disposable, unannotated book. No online calls. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isRecord } from '../../packages/core/src/types'

const prior = process.argv.includes('--prior')
const root = path.resolve(import.meta.dir, '../..')
const runner = path.join(root, prior ? 'tmp/a1-research/agent20/dist/mcp-server.cjs' : 'packages/antigravity-plugin/dist/mcp-server.cjs')
const sha256 = createHash('sha256').update(fs.readFileSync(runner)).digest('hex')
if (prior) assert.equal(sha256,'817271e23a626076b48798963585c84287d8b4a26b51540636e6811607b2a826')
const book = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-mcp-a1-'))
const output = path.join(root, 'output/playwright/a1')
fs.mkdirSync(output, {recursive: true})
const file = (num: number) => 'chapters/' + String(num).padStart(3,'0') + '.md'
const write = (n:number, text:string) => fs.writeFileSync(path.join(book,file(n)),
  '---\nid: ch-' + n + '\ntitle: 第' + n + '章\n---\n\n' + text + '\n')
const target = '她按册子上记的，把第三个滑钮推到了最左边。'
const raw = [
  '陆衡亲手把调机册交给了钟鸢。册子末页画着三只滑钮，第三只旁边是一支向左的箭头。',
  '钟鸢把册子从头读到了尾。<!-- @note: 密记甲 -->',
  '钟鸢一直没打开那本调机册。回家前，她把它塞进了碎纸机。<!-- @note: 密记乙 -->',
  '值夜的师傅叫住钟鸢，当着她的面讲了一遍操作要领，第三个滑钮向左推到底。',
]
const call = (tool: string, more: Record<string,unknown> = {}) => {
  const request = JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{
    name:'novel_'+tool, arguments:{workspaceRoot:book, chapterPath:file(27), ...more},
  }})+'\n'
  const line = execFileSync('node', [runner], {cwd:book, input:request, encoding:'utf8',windowsHide:true,
    timeout:20000,env:{ ...Object.fromEntries(Object.entries(process.env).filter(([k])=>
      /^(systemroot|temp|tmp|path|pathext|comspec|windir|home|userprofile)$/i.test(k))) }}).trim()
  assert(!/密记|@note/.test(line))
  const packet:unknown = JSON.parse(line)
  assert(isRecord(packet) && isRecord(packet.result) && !packet.result.isError, tool)
  const content = packet.result.content
  assert(Array.isArray(content) && isRecord(content[0]) && typeof content[0].text==='string')
  const result:unknown = JSON.parse(content[0].text)
  assert(!/密记|@note/.test(JSON.stringify(result)))
  return result
}
try {
  fs.mkdirSync(path.join(book,'chapters'))
  fs.mkdirSync(path.join(book,'.novel'))
  fs.writeFileSync(path.join(book,'book.yaml'),'title: 调机\n')
  for (let n=1;n<=27;n++) write(n,'街上还有人在摆摊。风从旧店的门缝里钻进来。')
  write(2,raw[0])
  write(3,raw[1])
  write(27,'钟鸢摘下手套。\n\n'+target)
  const start = fs.readFileSync(path.join(book,file(27)))
  const states = []
  for (const state of ['读过','未读','另有人教']) {
    if (state==='未读') write(3,raw[2])
    if (state==='另有人教') write(13,raw[3])
    const context=call('get_writing_context',{selectionText:target})
    const lint=call('lint_chapter')
    const search=call('search_passages',{query:'碎纸机'})
    const proof=prior?undefined:call('trace_evidence',{line:1,selectionText:target})
    assert(isRecord(context) && typeof context.markdown==='string')
    if (!prior) {
      assert(isRecord(proof) && Array.isArray(proof.questions))
      assert.equal(proof.questions.length,state==='读过'?0:1)
      if (state!=='读过') assert.equal(proof.questions[0].target.text,'按册子上记的')
      assert(context.markdown.includes(state==='读过'?'从头读到了尾':'一直没打开'))
      if(state==='另有人教') assert(context.markdown.includes('操作要领'))
    }
    assert(isRecord(search))
    if (state!=='读过') assert.equal(search.total,1)
    states.push({state,context:context.markdown,lint,searchHits:search.total,proof})
  }
  assert.deepEqual(fs.readFileSync(path.join(book,file(27))),start)
  const unchanged=new Set(states.map(s=>s.context)).size===1
  assert.equal(unchanged,prior)
  fs.writeFileSync(path.join(output,prior?'agent20.json':'agent21.json'),
    JSON.stringify({sha256,synthetic:true,unchanged,states},null,2))
  console.log({prior,unchanged,searchHits:states.map(s=>s.searchHits),chapterUntouched:true})
} finally {
  if (path.dirname(book)===os.tmpdir() && /^nc-mcp-a1-[a-z0-9]{6}$/i.test(path.basename(book)))
    fs.rmSync(book,{recursive:true,force:true})
}
