import {expect,test} from 'bun:test'
import {createHash} from 'node:crypto'
import {
  assembleContextPack, changedEvidencePoints, emptyEvidenceMemory, EvidenceDesk, EvidenceIndex, evidencePosition, findWritingLeads,
  isRecord, muteTrace, planEvidenceAudit, precedes, readEvidenceMemory, recalledClaims, rememberClaims, reviewEvidence,
  verifyEvidenceReply, type AuditBatch, type Chapter, type EvidenceBook, type EvidenceHost, type EvidenceMemory,
  type EvidenceResult, type EvidenceText, type ReadingClaim, type TraceRequest,
} from '../src/browser'
import {isEvidenceResult} from '../../shared/evidenceProtocol'
import {isViewEvent} from '../../shared/protocol'

const hash=(value:string)=>createHash('sha256').update(value).digest('hex')
const chapter=(i:number,...paragraphs:string[]):Chapter=>({id:'c'+i,title:'章'+i,sourcePath:'chapters/'+i+'.md',
  paragraphs,beat:'',header:'',dismissed:[]})
function example(){
  return [
    chapter(1,'关雨从没拆开那封家信。','<!-- @note: 被遮起来的材料','这行也不能外发 --> 剩余文字。'),
    chapter(2,'老姚在台阶上告诉关雨，铜钥匙塞在木马肚子里。'),
    chapter(3,'关雨推开门。','她照家信里写的，从木马肚子里取出铜钥匙。'),
    chapter(4,'一年以后，她才第一次看到家信。'),
  ]
}
const book=(chapters=example()):EvidenceBook=>({chapters,entries:[],branch:'main'})
const request=(ch:Chapter,line=0,mode:TraceRequest['mode']='before'):TraceRequest=>({
  source:ch.sourcePath!,line,start:0,end:ch.paragraphs[line].length,mode,
})
const asNote=(index:EvidenceIndex,at:TraceRequest)=>reviewEvidence(index,at,emptyEvidenceMemory(),hash)
const ref=(p:EvidenceText,quote=p.text)=>({id:p.id,quote})

test('手稿直接召回前因、反证与替代动作，只标来历，资料和后文不能证明人物知情',()=>{
  const chapters=example()
  const index=new EvidenceIndex(book(chapters))
  for(const at of [request(chapters[2],1),request(chapters[0],0,'after'),
      request(chapters[2],0,'chapter'),request(chapters[0],0,'book')]){
    const s=asNote(index,at)
    expect(s.notes.map(n=>n.target.text)).toEqual(['照家信里写的'])
    expect(s.notes[0].links[0].passage.text).toContain('从没拆开')
    expect(JSON.stringify(s)).not.toMatch(/被遮|这行也不能/)
  }
  const focus=request(chapters[2],1)
  expect(asNote(index,focus).leads.some(l=>l.passage.text.includes('老姚'))).toBe(true)
  expect(asNote(index,focus).leads.every(l=>l.passage.order<=2)).toBe(true)
  expect(asNote(index,{...focus,reader:true}).notes).toHaveLength(0)
  const memory=emptyEvidenceMemory()
  const n=asNote(index,focus).notes[0]
  muteTrace(index,memory,n,hash)
  expect(reviewEvidence(index,focus,memory,hash).muted).toBe(1)
  chapters[1].paragraphs.push('关雨到家后拆开家信，逐字读完。')
  const fresh=new EvidenceIndex(book(chapters))
  expect(reviewEvidence(fresh,focus,memory,hash).notes).toHaveLength(0)
  expect(reviewEvidence(fresh,focus,memory,hash).muted).toBe(0)
})
test('人物、读者和获准回查后文的范围不同，隐藏材料、凭据、不完整批注和代码示例都不能进入请求',()=>{
  const chapters=example()
  chapters[1].storyTime=30
  chapters[0].paragraphs.push('~~~txt','不应发出的示例','~~~','api_key=abcdefgh123456789','<!-- @note: 保密','此处也保密')
  const index=new EvidenceIndex(book(chapters))
  const at=request(chapters[2],1)
  const prompt=planEvidenceAudit(index,at).batches[0].prompt
  expect(prompt).not.toMatch(/老姚|一年以后|被遮|也不能|保密|不应发出|api_key/)
  expect(prompt).toContain('剩余文字')
  expect(planEvidenceAudit(index,{...at,reader:true}).batches[0].prompt).toContain('老姚')
  expect(()=>index.focus(request(chapters[0],1))).toThrow()
  expect(()=>index.focus(request(chapters[0],2))).toThrow()
  expect(()=>index.focus(request(chapters[0],8))).toThrow()
  const dup=new EvidenceIndex(book([...chapters,chapters[2]]))
  expect(()=>dup.focus(at)).toThrow()
})
test('一次保存包含多个远隔改动，优先定位第二个变动中的前因。备注、代码和已移到别处的原句不充当检索种子',()=>{
  const before=['秋天。','灯火渐远。','关雨已经读完家信。','白墙。','临近天亮。']
  const after=['初秋。','桥下有人。','灯火渐远。','关雨没有读过家信。','白墙。','天亮。']
  const a=chapter(1,...after)
  const b=chapter(2,'她照家信里写的，关掉了台灯。')
  const changes=changedEvidencePoints(a.sourcePath!,before,after)
  expect(changes.map(c=>c.request.line).sort()).toEqual([0,1,3,5])
  expect(changes[0].seed).toBe('关雨已经读完家信。')
  const index=new EvidenceIndex(book([a,b]))
  const issue=reviewEvidence(index,changes[0].request,emptyEvidenceMemory(),hash,changes[0])
  expect(issue.notes[0].target.text).toBe('照家信里写的')
  expect(changedEvidencePoints(a.sourcePath!,after,after)).toEqual([])
  const moved=changedEvidencePoints(a.sourcePath!,before,[before[2],before[0],before[1],...before.slice(3)])
  expect(moved.filter(m=>m.seed)).toEqual([])
  const hidden=['<!-- @note:','关雨已经读完家信。','-->','~~~','关雨没看过家信。','~~~']
  const hiddenEdits=changedEvidencePoints(a.sourcePath!,[...hidden,'冬天。'],['冬天。'])
  expect(JSON.stringify(hiddenEdits)).not.toContain('家信')
  const deleted=changedEvidencePoints(a.sourcePath!,before,before.filter((_,i)=>i!==2))
  expect(deleted[0].request.line).toBe(2)
  expect(deleted[0].seed).toBe(before[2])
})
test('删掉前提动作时仅用旧文做本地召回，补上独立出处后停止提示',()=>{
  const chapters=example()
  chapters[0].paragraphs[0]='关雨站在檐下听风。'
  const at=request(chapters[0],0,'after')
  const seed='关雨打开家信，逐字读完，又拿手绢细细包好。'
  const run=()=>reviewEvidence(new EvidenceIndex(book(chapters)),at,emptyEvidenceMemory(),hash,{seed})
  expect(run().notes.map(n=>n.target.text)).toEqual(['照家信里写的'])
  expect(JSON.stringify(run())).not.toContain('手绢')
  expect(planEvidenceAudit(new EvidenceIndex(book(chapters)),at,2400,{seed}).batches[0].prompt).not.toContain('手绢')
  chapters[1].paragraphs.push('关雨把家信读完了。')
  expect(run().notes).toHaveLength(0)
})
test('没有共同词组的单字出处能双向回查，不能因“信号”“信用”或主体换人而误报',()=>{
  const a=chapter(1,'齐蕴没有拆信。')
  const b=chapter(31,'齐蕴照信里写的，关掉了台灯。')
  const chapters=[a,...Array.from({length:29},(_,i)=>chapter(i+2,'水面上尽是远处的灯影。')),b]
  for (const subject of ['齐蕴','她']) {
    b.paragraphs[0]=subject+'照信里写的，关掉了台灯。'
    const index=new EvidenceIndex(book(chapters))
    for(const q of [request(b),request(a,0,'after'),request(a,0,'book')]) {
      expect(asNote(index,q).notes.map(n=>n.target.text)).toEqual(['照信里写的'])
    }
    expect(planEvidenceAudit(index,request(b)).batches[0].passages.some(t=>t.order===0)).toBeTrue()
  }
  b.paragraphs[0]='齐蕴照信里写的，关掉了台灯。'
  for (const other of ['齐蕴没有看到信号。','齐蕴没读完信用报告。','段风没拆信。','齐蕴没收到发信人的口头通知。']) {
    a.paragraphs[0]=other
    expect(asNote(new EvidenceIndex(book(chapters)),request(b)).notes).toEqual([])
  }
})
test('同一出处先读后否认时看最后一次记载，不能被别人的阅读或另一种材料顶替',()=>{
  const a=chapter(1,'沈园没看过这份病历。')
  const b=chapter(2,'陶安看过这份病历。')
  const c=chapter(3,'沈园按照病历上写的，找到楼号。')
  const issues=()=>asNote(new EvidenceIndex(book([a,b,c])),request(c)).notes.map(n=>n.target.text)
  expect(issues()).toEqual(['按照病历上写的'])
  b.paragraphs[0]='沈园看过这份病历。'
  expect(issues()).toEqual([])
  b.paragraphs.push('沈园后来才说自己从没有看过病历。')
  expect(issues()).toEqual(['按照病历上写的'])
  a.paragraphs[0]='沈园没有收到日历。'
  b.paragraphs=['窗外是雷雨。']
  expect(issues()).toEqual([])
})
test('公开资料卡按剧情线、出现时点和出处过滤，作者私注不参与截段',()=>{
  const chapters=example()
  const entry={name:'铜钥匙',kind:'资料',category:'source' as const,summary:'铜钥匙重一钱。',detail:'',origin:'',
    sourcePath:'sources/1.md'}
  const index=new EvidenceIndex({...book(chapters),entries:[entry,{...entry,branch:'other',summary:'其他线'},
    {...entry,availableFromChapter:'c4',summary:'不可预知'},{...entry,availableFromChapter:'缺失',summary:'未知时间'}]})
  const relevant=index.references(index.focus(request(chapters[2],1)))
  expect(relevant.map(p=>p.text)).toEqual(['铜钥匙重一钱。'])
})
test('引文逐字唯一，禁止跨时点、越界、伪造、凭据与任何写入指令字段',()=>{
  const chapters=example()
  const index=new EvidenceIndex(book(chapters))
  const batch=planEvidenceAudit(index,request(chapters[2],1)).batches[0]
  const early=batch.passages.find(p=>p.order===0 && p.line===0)!
  const spec={id:'T',quote:'照家信里写的',verdict:'ask',why:'先核对信从何来。',routes:[],against:[ref(early)],other:[]}
  const check=(patch:Record<string,unknown>,b=batch)=>verifyEvidenceReply(b,JSON.stringify({checks:[{...spec,...patch}]}))
  const receipt=check({})
  expect(receipt.ok && receipt.claims[0].target.start).toBe(1)
  for(const patch of [{id:'X'},{quote:'照着家信'},{edit:'改字'},{verdict:'supported'},{verdict:'unknown'},
    {why:'Bearer abcdefghijklmnop'},{routes:[[]]},{against:[{id:'T',quote:'她'}]},{against:[ref(early),ref(early)]},
    {against:[{...ref(early),replacement:'删'}]}]) expect(check(patch).ok).toBe(false)
  const later=index.rows.at(-1)!
  expect(check({against:[ref(later)]},{...batch,passages:[later]}).ok).toBe(false)
  expect(check({quote:'她'},{...batch,targets:[{...batch.targets[0],text:'她与她'}]}).ok).toBe(false)
  expect(verifyEvidenceReply(batch,JSON.stringify({checks:[spec,spec]})).ok).toBe(false)
  expect(verifyEvidenceReply(batch,'[]').ok).toBe(false)
  expect(verifyEvidenceReply(batch,'{"checks":[]}')).toEqual({ok:true,claims:[]})
})
test('独立来路、必要条件、同章上游变化和恢复按当前版本重新核对',()=>{
  const history=[chapter(1,'信送到门口。','有人拆了信。'),chapter(2,'她读到口令。'),chapter(3,'邻居告诉她口令。'),chapter(4,'她说出口令。')]
  const index=new EvidenceIndex(book(history))
  const [a,b,c,d,e]=index.rows
  const memory=emptyEvidenceMemory()
  const bind=(p:EvidenceText,routes:EvidenceText[][])=>{
    const batch:AuditBatch={targets:[p],passages:routes.flat(),tokens:0,prompt:'',reader:false,omitted:0}
    const claim:ReadingClaim={target:p,verdict:'supported',why:'两处可对读。',routes,other:[],against:[]}
    rememberClaims(index,memory,batch,[claim],hash)
  }
  bind(b,[[a]])
  bind(c,[[b]])
  bind(e,[[c],[d]])
  const read=()=>recalledClaims(new EvidenceIndex(book(history)),request(history[3]),readEvidenceMemory(JSON.parse(JSON.stringify(memory))),hash)[0]
  expect(read().links).toHaveLength(2)
  history[0].paragraphs[0]='信送错了门。'
  expect(read().links.map(l=>l.passage.text)).toEqual(['邻居告诉她口令。'])
  expect(read().state).toBe('open')
  const downstream=recalledClaims(new EvidenceIndex(book(history)),request(history[0],0,'after'),memory,hash)
  expect(downstream.map(n=>n.target.text)).toContain('她说出口令。')
  history[2].paragraphs[0]='邻居没有回来。'
  expect(read().links).toHaveLength(0)
  history[0].paragraphs[0]='信送到门口。'
  history[2].paragraphs[0]=d.text
  expect(read().state).toBe('supported')
  history[3].paragraphs.unshift('过了许久。')
  const moved=recalledClaims(new EvidenceIndex(book(history)),request(history[3],1),memory,hash)
  expect(moved[0].target.line).toBe(1)
  history[3].paragraphs[1]='她说出新的口令。'
  expect(recalledClaims(new EvidenceIndex(book(history)),request(history[3],1),memory,hash)).toHaveLength(0)
})
test('上游新添条件、改判待核、清空旧解读或引文位置不再唯一，都不能让下游继续显示成立',()=>{
  const history=[chapter(1,'收银台前放着纸条。'),chapter(2,'票价改为十二元。'),
    chapter(3,'维修员从纸条上得知新票价。'),chapter(4,'他在黑板上写下12。')]
  const index=new EvidenceIndex(book(history))
  const [a,,c,d]=index.rows
  const memory=emptyEvidenceMemory()
  function record(target:EvidenceText,from:EvidenceText,verdict:'supported'|'open'|'empty'='supported'){
    const batch:AuditBatch={targets:[target],passages:[from],tokens:0,prompt:'',reader:false,omitted:0}
    rememberClaims(index,memory,batch,verdict==='empty'?[]:[
      {target,verdict,why:'一条途径。',routes:verdict==='open'?[]:[[from]],other:[],against:[]},
    ],hash)
  }
  const state=()=>recalledClaims(new EvidenceIndex(book(history)),request(history[3]),readEvidenceMemory(memory),hash)[0]?.state
  record(c,a)
  record(d,c)
  expect(state()).toBe('supported')
  history[1].paragraphs.push('原先的纸条已经作废。')
  expect(state()).toBe('open')
  const additions=recalledClaims(new EvidenceIndex(book(history)),request(history[1],1,'after'),memory,hash)
  expect(additions.map(n=>n.target.text)).toEqual([c.text,d.text])
  expect(additions.every(n=>n.state==='open')).toBeTrue()
  history[1].paragraphs.pop()
  expect(state()).toBe('supported')
  history[0].paragraphs.unshift(a.text)
  expect(state()).toBe('open')
  history[0].paragraphs.shift()
  expect(state()).toBe('supported')
  record(c,a,'open')
  expect(state()).toBe('open')
  record(c,a)
  record(d,c)
  expect(state()).toBe('supported')
  record(c,a,'empty')
  expect(state()).toBe('open')
})
test('整稿按预算、批数分页，超长段无损分割，邻文不得和目标重叠',()=>{
  const text='我们在堤坝下等了很久。'.repeat(380)
  const ch=chapter(1,text,...Array.from({length:80},(_,i)=>'船头记号是第'+i+'页。'))
  const index=new EvidenceIndex(book([ch]))
  expect(index.rows.filter(p=>p.line===0).map(p=>p.text).join('')).toBe(text)
  const at=request(ch,1,'book')
  const ids:string[]=[]
  let offset:number|undefined=0
  while (offset!==undefined) {
    const plan=planEvidenceAudit(index,at,2400,{offset,maxBatches:2})
    expect(plan.batches.length).toBeLessThanOrEqual(2)
    for(const b of plan.batches){
      expect(b.tokens).toBeLessThanOrEqual(2400)
      for(const p of b.targets) ids.push(p.id)
      expect(b.passages.every(p=>b.targets.some(t=>precedes(p,t)))).toBe(true)
    }
    expect(plan.skipped).toBe(0)
    offset=plan.nextOffset
  }
  expect(ids).toEqual(index.rows.map(p=>p.id))
  expect(planEvidenceAudit(index,at,20,{maxBatches:1}).skipped).toBeGreaterThan(0)
})
test('只读前文随工单冻结，重复原句需显式位置，拒绝未来或私注坐标',()=>{
  const chapters=example()
  const current=chapters[2]
  const options={chapter:current,allChapters:chapters,entries:[],selectionText:current.paragraphs[1]}
  const target=evidencePosition(request(current,1))
  const hits=findWritingLeads(options)
  expect(hits.some(h=>h.passage.order===1)).toBe(true)
  const trace={target,passages:hits.map(h=>evidencePosition(h.passage))}
  const pack=()=>assembleContextPack({...options,selection:{trace}})
  expect(pack().sections.filter(s=>s.id.startsWith('trace-')).length).toBe(hits.length)
  expect(pack().markdown).not.toMatch(/被遮|也不能|一年以后/)
  const original=pack().markdown
  chapters[0].paragraphs[0]='关雨看过那封家信。'
  expect(pack().markdown).not.toBe(original)
  current.paragraphs.push(options.selectionText)
  expect(findWritingLeads(options)).toHaveLength(0)
  expect(findWritingLeads(options,target).length).toBeGreaterThan(0)
  for(const point of [request(chapters[3]),request(current,1),request(chapters[0],1)]){
    trace.passages=[evidencePosition(point)]
    expect(pack().sections.some(s=>s.id.startsWith('trace-'))).toBe(false)
  }
})
function deskFixture(){
  const chapters=example()
  const req=request(chapters[2],1)
  let memory:EvidenceMemory=emptyEvidenceMemory()
  let seq=0
  const host:EvidenceHost={
    snapshot:()=>({book:book(chapters),source:req.source,scope:'A'}),
    read:()=>memory,write:async m=>{memory=m},hash,nonce:()=>String(++seq),budget:()=>2400,routes:()=>['subscription'],
    approve:async()=>async()=>({text:'{"checks":[]}'}),
  }
  const desk=new EvidenceDesk(host)
  const page=(r:EvidenceResult)=>{
    expect(isEvidenceResult(r)).toBe(true)
    if(r.status!=='ready') throw Error(r.message)
    return r
  }
  const open=async()=>{
    const p=page(await desk.handle({action:'scan',request:req}))
    const result=page(await desk.handle({action:'prepare',session:p.session,offset:0}))
    return {action:'audit' as const,route:'subscription' as const,session:p.session,preview:result.preview!.id}
  }
  return {chapters,req,desk,page,open,host}
}
test('仅收已预览、已批准的本批回答，确认只能用一次，离线与读取都不自动派单',async()=>{
  const {desk,open,page,host}=deskFixture()
  const sent:string[]=[]
  host.approve=async(route,preview)=>async batch=>{
    expect(route).toBe('subscription')
    expect(batch.prompt).toBe(preview.prompts[0])
    sent.push(batch.prompt)
    return {text:'{"checks":[]}'}
  }
  const ticket=await open()
  expect(sent).toEqual([])
  expect((await desk.handle({...ticket,preview:'bypass'})).status).toBe('stale')
  expect(sent).toEqual([])
  const fresh=await open()
  const result=page(await desk.handle(fresh))
  expect(result.report?.received).toBe(1)
  expect(sent).toHaveLength(1)
  expect((await desk.handle(fresh)).status).toBe('stale')
  expect(sent).toHaveLength(1)
})
test('确认期间、发出后和另一面板改动材料，旧结果与旧保留按钮全部失效',async()=>{
  for(const phase of ['approve','receive','journal']){
    const {desk,open,host,chapters}=deskFixture()
    const ticket=await open()
    let sent=0
    host.approve=async()=>{
      if(phase==='approve') chapters[0].paragraphs[0]+='新内容'
      return async()=>{
        sent++
        if (phase==='receive') chapters[1].storyTime=99
        if (phase==='journal') host.read=()=>({muted:['changed'],notes:[]})
        return {text:'{"checks":[]}'}
      }
    }
    expect((await desk.handle(ticket)).status).toBe('stale')
    expect(sent).toBe(phase==='approve'?0:1)
    expect((await desk.handle({action:'mute',session:ticket.session,index:0})).status).toBe('stale')
  }
})
test('取消、无效回执及不可用通道均不更新依据，也不产生写作动作',async()=>{
  const {desk,open,page,host}=deskFixture()
  let writes=0
  host.write=async()=>{writes++}
  host.approve=async()=>undefined
  expect((await desk.handle(await open())).status).toBe('cancelled')
  host.approve=async()=>async()=>({text:'{"checks":[{"edit":"插入正文"}]}'})
  const result=page(await desk.handle(await open()))
  expect(result.report?.received).toBe(0)
  expect(result.report?.reason).toBeTruthy()
  const ticket=await open()
  host.approve=async()=>async(_,signal)=>{
    await desk.handle({action:'cancel',session:ticket.session})
    expect(signal.aborted).toBe(true)
    return {text:'{"checks":[]}'}
  }
  expect((await desk.handle(ticket)).status).toBe('cancelled')
  host.routes=()=>[]
  expect((await desk.handle(await open())).status).toBe('stale')
  expect(writes).toBe(0)
})
test('跨进程边界拒绝附带的自定义材料、原始提示、越权通道与越界选区',()=>{
  const check=(request:unknown)=>isViewEvent({type:'evidence',requestId:3,version:9,request})
  const req=request(example()[0])
  expect(check({action:'scan',request:req})).toBe(true)
  expect(check({action:'scan',request:{...req,seed:'private'}})).toBe(false)
  expect(check({action:'scan',request:{...req,end:0}})).toBe(false)
  const args={action:'audit',session:'a',preview:'b',route:'subscription'}
  expect(check(args)).toBe(true)
  for(const extra of [{route:'unknown'},{prompt:'override'},{sourcePath:'a'},{approved:true}]) expect(check({...args,...extra})).toBe(false)
  expect(isEvidenceResult({status:'ready',request:req})).toBe(false)
  expect(isRecord(readEvidenceMemory({notes:[{}],muted:[]}))).toBe(true)
})
