import { performance } from 'node:perf_hooks'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'
import { EvidenceIndex, emptyEvidenceMemory, reviewEvidence,planEvidenceAudit,type TraceRequest } from '../../packages/core/src/browser'

const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
const chapters=Array.from({length:240},(_,i)=>({
  id:'vol-'+i,sourcePath:'chapters/长篇 '+i+'.md',title:'行程 '+i,paragraphs:Array.from({length:80},(_,j)=>
    '船过第'+(i*80+j+1)+'道弯。'+['有人在船舱里数着窗外的灯火。','她看见房檐上落了一只麻雀。','两岸石头嶙峋，落水的树影很长。','她把一碗豆腐汤端到桌上。'][j%4]+
    '远处的山像一只睡着的鹰。码头上的人还在等下一班船。'+(j%11===0?'她终于认出石阶边码头的老人。':'')),
}))
chapters[3].paragraphs[15]='向莹没有打开那份电文。'
chapters[106].paragraphs[30]='报务员在楼下亲口告诉向莹，忽略红灯，等绿灯闪三下。'
chapters[228].paragraphs[24]='向莹出了船舱。'
chapters[228].paragraphs[25]='她照着电文上写的，等到绿灯闪了三下才靠岸。'
const start=performance.now()
const index=new EvidenceIndex({chapters,entries:[],branch:'main'})
const built=performance.now()
const req=(i:number,line:number,mode:TraceRequest['mode']):TraceRequest=>({
  source:chapters[i].sourcePath,line,start:0,end:chapters[i].paragraphs[line].length,mode})
const q=req(228,25,'before')
const memory=emptyEvidenceMemory()
const prior=reviewEvidence(index,q,memory,hash)
const found=performance.now()
const later=reviewEvidence(index,req(3,15,'after'),memory,hash)
const linked=performance.now()
const plan=planEvidenceAudit(index,q,2400)
const planned=performance.now()
const full=process.argv.includes('--book')?reviewEvidence(index,{...q,mode:'book'},memory,hash):undefined
const end=performance.now()
const stats={synthetic:true,characters:chapters.reduce((n,ch)=>n+ch.paragraphs.join('').length,0),
  chapters:chapters.length,rows:index.rows.length,milliseconds:{index:built-start,prior:found-built,after:linked-found,
    plan:planned-linked,full:full?end-planned:undefined},
  top:prior.leads.slice(0,5).map(x=>x.passage.order+1),ask:prior.notes.map(n=>n.target.text),
  downstream:later.notes.map(n=>n.target.text),budget:plan.tokens,fullFindings:full?full.notes.length+full.more:undefined,
  rssMiB:Math.round(process.memoryUsage.rss()/1048576)}
console.log(JSON.stringify(stats))
assert(stats.top.includes(4)&&stats.top.includes(107))
assert.deepEqual(stats.ask,['照着电文上写的'])
assert.deepEqual(stats.downstream,stats.ask)
assert(plan.tokens<=2400)
