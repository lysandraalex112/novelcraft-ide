/** Locked synthetic inputs only. Do not load a key, rubric or manuscript. */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import assert from 'node:assert/strict'
import { authorStyleAdvice, observeAuthorStyle, EvidenceIndex, planEvidenceAudit, verifyEvidenceReply,
  buildModelPreview, resemblesCredential, type AuditBatch } from '../../packages/core/src/browser'
import { requestSubscriptionCandidate } from '../../packages/vscode-ext/src/subscription'

const sha=(s:string)=>createHash('sha256').update(s).digest('hex')
const root=path.resolve(import.meta.dir,'../..')
const file=path.join(import.meta.dir,'holdout.ts')
assert.equal(sha(readFileSync(file,'utf8').replaceAll('\r\n','\n')),'fe2413b545b50fcafd1ce44d04162f519b478facb5db6b5bd4d4a95fa06470f1')
const { readingSet,styleSet }=await import('./holdout')
const mode=process.argv[2]
assert(mode==='--dry' || mode==='--send-synthetic')
const model='gemini-4-carbon-low'
const dir=path.join(root,'output/playwright/a1/holdout',model)
mkdirSync(dir,{recursive:true})
let calls=0
async function evaluate(id:string,arm:string,prompt:string,corpus:string,batch?:AuditBatch) {
  assert(!resemblesCredential(prompt) && !/评审用|评分表|@note|[a-zA-Z]:\\/.test(prompt))
  const tag=id+'-'+arm+'-'+sha(prompt).slice(0,10)
  const out=path.join(dir,tag+'.json')
  if(mode==='--dry') {console.log(tag,prompt.length,sha(corpus).slice(0,12));return}
  if (existsSync(out)) return
  assert(++calls<=17)
  const t=Date.now()
  const result=await requestSubscriptionCandidate(prompt,new AbortController().signal,()=>true,batch?'audit':'revision',model)
  const elapsed=Date.now()-t
  const verification=arm==='audit' && batch && result.text?verifyEvidenceReply(batch,result.text):undefined
  const entry={id,arm,model,synthetic:true,tag,input:sha(prompt),corpus:sha(corpus),elapsed,
    usage:result.usage,error:result.errorCategory,answer:result.text,validated:verification?.ok}
  console.log(tag,elapsed,result.errorCategory??'received',verification?.ok)
  writeFileSync(result.text?out:out+'.failed-'+t,JSON.stringify(entry,null,2),{flag:'wx'})
  assert(result.text,'未收到有效答案，不自动重发。')
}
for (const [i,story] of readingSet.entries()) {
  const chapters=story.map((text,n)=>({title:'第'+(n+1)+'章',id:'c'+n,sourcePath:'chapters/'+n+'.md',paragraphs:[text]}))
  const index=new EvidenceIndex({chapters,entries:[],branch:'main'})
  const last=chapters.at(-1)!
  const [batch]=planEvidenceAudit(index,{mode:'before',source:last.sourcePath,line:0,start:0,end:last.paragraphs[0].length},2400).batches
  const corpus=batch.prompt.slice(batch.prompt.indexOf('待核片段\n{'))
  assert(story.every(text=>corpus.includes(text)) && batch.passages.length===story.length-1)
  const control=['检查待核片段有没有值得回查的字词。如果有，只给最小短语、证据编号和一句理由。若存在别的成立方式，把它一起列出。允许回答无需提醒或信息不足。先不改稿。只用所给原文，不补写设定。','返回一行 JSON {"answer":"检查结果"}。',corpus].join('\n')
  for (const arm of (i%2?['control','audit']:['audit','control'])) await evaluate('Q'+(i+1),arm,arm==='audit'?batch.prompt:control,corpus,batch)
}
const scope={bookKey:'holdout',branch:'main'}
const observations=styleSet.history.flatMap((s,i)=>observeAuthorStyle({...scope,source:String(i),origin:'manual',...s})??[])
assert.equal(observations.length,3)
for(const [i,r] of styleSet.requests.entries()) {
  const context={...scope,enabled:true,template:'novel',...r,observations} as const
  const conditional=authorStyleAdvice(context).prompt
  const withoutCondition=authorStyleAdvice({...context,instruction:''}).prompt.split('。').slice(0,2).join('。')+'。'
  const example='同类写法范例，只参考表达，不得借用情节或人物。\n'+styleSet.example
  const corpus=buildModelPreview(r.instruction,r.text,example)
  const arms=[['E',example],['N',example+'\n'+withoutCondition],['R',conditional?example+'\n'+conditional:example]]
  for (const [arm,materials] of [...arms.slice(i),...arms.slice(0,i)]) {
    await evaluate('S'+(i+1),arm,buildModelPreview(r.instruction,r.text,materials),corpus)
  }
}
