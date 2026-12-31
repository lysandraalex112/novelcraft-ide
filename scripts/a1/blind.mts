import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import assert from 'node:assert/strict'
import { styleSet } from './holdout'
const dir=path.resolve(import.meta.dir,'../../output/playwright/a1/holdout/gemini-4-carbon-low')
const sha=(s:string)=>createHash('sha256').update(s).digest('hex')
const answers=readdirSync(dir).filter(n=>/^S[1-3]-[ENR]-.*\.json$/.test(n)).map(file=>{
  const {arm,id,answer}=JSON.parse(readFileSync(path.join(dir,file),'utf8'))
  assert.equal(typeof answer,'string')
  return {arm,id,answer,order:sha(id+'|'+answer)}
})
const sheet:string[]=[]
const keys:string[]=[]
for(const [i,request] of styleSet.requests.entries()){
  sheet.push('## 稿 '+(i+1),'',request.instruction,'',request.text,'')
  const items=answers.filter(a=>a.id==='S'+(i+1)).sort((a,b)=>a.order.localeCompare(b.order))
  assert.equal(items.length,3)
  for(const [j,p] of items.entries()){
    const tag=(i+1)+['甲','乙','丙'][j]
    sheet.push(tag+'　'+p.answer,'')
    keys.push(tag+' '+p.arm+' '+p.order)
  }
}
if(process.argv.includes('--reveal')) console.log(keys.join('\n'))
else writeFileSync(path.join(dir,'..','anonymous.md'),sheet.join('\n'))
