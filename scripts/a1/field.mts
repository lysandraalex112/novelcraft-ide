/** Two independent, one-turn subscription calls per pair. Only the hash-pinned
 * unannotated exercise sheet is read. No answer keys, workspaces or history. */
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { EvidenceIndex } from '../../packages/core/src/evidenceSearch'
import { planEvidenceAudit, verifyEvidenceReply } from '../../packages/core/src/evidenceAudit'
import { requestSubscriptionCandidate } from '../../packages/vscode-ext/src/subscription'

const sha=(s:string)=>createHash('sha256').update(s).digest('hex')
const root=path.resolve(import.meta.dir,'../..')
const sheet=fs.readFileSync(path.join(root,'tmp/a1-research/main/NovelCraft-Architecture-A1/field/inputs.md'),'utf8')
assert.equal(sha(sheet),'cc3f1e8f28b1541081fa88bc3b23a079b90747edd79237fbb10b0f3f1e4339fe')
const cases=sheet.split(/^## \d\d\n/gm).slice(1)
assert.equal(cases.length,6)
const model='gemini-4-carbon-low'
const dir=path.join(root,'output/playwright/a1/field',model)
fs.mkdirSync(dir,{recursive:true})
const [action, choice]=process.argv.slice(2)
assert(action==='--dry' || action==='--send-synthetic')
assert(choice && /^(all|[1-6])$/.test(choice))
for (const [i,exercise] of cases.entries()) {
  if (choice!=='all' && i+1!==Number(choice)) continue
  const chapters=exercise.trim().split(/\n\n/).map((p,n)=>({
    title:'第'+(n+1)+'章',id:'c'+n,sourcePath:'chapters/'+n+'.md',paragraphs:[p.slice(2)],
  }))
  const index=new EvidenceIndex({chapters,entries:[],branch:'main'})
  const last=chapters.at(-1)!
  const req={mode:'before',source:last.sourcePath,line:0,start:0,end:last.paragraphs[0].length} as const
  const [batch]=planEvidenceAudit(index,req,2400).batches
  assert(batch && batch.passages.length===chapters.length-1)
  const corpus=batch.prompt.slice(batch.prompt.indexOf('待核片段\n{'))
  for (const ch of chapters) assert(corpus.includes(ch.paragraphs[0]))
  const control=[
    '检查待核片段有没有值得回查的字词。如果有，只给最小短语、证据编号和一句理由。若存在别的成立方式，把它一起列出。允许回答无需提醒或信息不足。先不改稿。只用所给原文，不补写设定。',
    '返回一行 JSON {"answer":"检查结果"}。',corpus].join('\n')
  for (const arm of (i%2===0?['control','audit']:['audit','control'])) {
    const prompt=arm==='audit'?batch.prompt:control
    assert(!/评审用|评审表|合成短题|应当避免|@note|[a-zA-Z]:\\/.test(prompt))
    const tag=[i+1,arm,sha(prompt).slice(0,10)].join('-')
    const file=path.join(dir,tag+'.json')
    if(action==='--dry') { console.log(tag,prompt.length,sha(corpus).slice(0,12));continue }
    if (fs.existsSync(file)) {console.log('已有记录，跳过',tag);continue}
    const started=Date.now()
    const result=await requestSubscriptionCandidate(prompt,new AbortController().signal,()=>true,'audit',model)
    const elapsedMs=Date.now()-started
    const receipt=arm==='audit'&&result.text?verifyEvidenceReply(batch,result.text):undefined
    const summary={tag,model,synthetic:true,arm,input:sha(prompt),corpus:sha(corpus),elapsedMs,
      usage:result.usage,error:result.errorCategory,answer:result.text,validated:receipt?.ok}
    console.log(tag,elapsedMs,result.errorCategory||'received',receipt?.ok)
    if (!result.text) {
      fs.writeFileSync(path.join(dir,tag+'.failed-'+started+'.json'),JSON.stringify(summary,null,2),{flag:'wx'})
      process.exitCode=1;break
    }
    fs.writeFileSync(file, JSON.stringify(summary,null,2),{flag:'wx'})
  }
  if (process.exitCode) break
}
