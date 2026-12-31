import { useEffect, useRef, useState } from 'react'
import type { EvidenceAction, EvidenceLocation, EvidencePage, EvidenceText, TraceLink, TraceMode,
  TraceNote, TraceRequest } from '../../core/src/browser'
import type { HostBridge } from './bridge/hostBridge'

const choices:Record<TraceMode,string>={before:'查前文',after:'看后文影响',chapter:'查本章',book:'通查全书'}
const sourceNames={local:'本机线索',research:'资料核对',assistant:'助手解读',changed:'依据有变'}
const labels={ask:'待核',open:'待确认',supported:'有引文'}
const routes={subscription:'订阅助手',custom:'自配接口'}
const location=(p:EvidenceText)=>p.title+(p.entryIndex===undefined?' · 第 '+(p.line+1)+' 段':'')
export function EvidencePane({bridge,target,initial,stale,onVisit}:{
  bridge:HostBridge; target:EvidenceLocation; initial?:TraceMode; stale:boolean
  onVisit(p:EvidenceText,revise?:boolean):void
}) {
  const [page,setPage]=useState<EvidencePage>()
  const [running,setRunning]=useState<EvidenceAction['action']>()
  const [message,setMessage]=useState('')
  const [confirmClear,setConfirmClear]=useState(false)
  const counter=useRef(0)
  const host=useRef(bridge)
  host.current=bridge
  const pending=useRef<string|undefined>(undefined)
  const root=useRef<HTMLDivElement>(null)
  const reader=!!page?.request.reader
  const mode=page?.request.mode??initial??'before'
  const busy=!!running
  const disabled=busy||stale
  const send=async(action:EvidenceAction,done?:(p:EvidencePage)=>void)=>{
    if (!host.current.evidence || (stale && action.action!=='cancel')) return
    const ticket=++counter.current
    if(action.action==='audit') pending.current=action.session
    if(action.action==='scan') setPage(undefined)
    setRunning(action.action)
    setMessage('')
    setConfirmClear(false)
    try {
      const result=await host.current.evidence(action)
      if (ticket!==counter.current) return
      if (result.status!=='ready') {
        if (result.status==='stale') setPage(undefined)
        else setPage(p=>p && {...p,preview:undefined})
        setMessage(result.message)
        return
      }
      setPage(result)
      if (action.action==='mute') setMessage('已保留原文。相同依据下不再提醒这一处。')
      if (action.action==='forget') setMessage('已清空本书当前剧情线保存的核对结果和保留记录。')
      if (action.action==='restore') setMessage('已恢复本书当前剧情线的提醒。')
      if (['scan','page','audit'].includes(action.action)) root.current?.scrollTo(0,0)
      done?.(result)
    } catch {
      if(ticket===counter.current) setMessage('本轮核对没有完成，请回到正文重新查找。')
    } finally {
      if(ticket===counter.current) {setRunning(undefined); pending.current=undefined}
    }
  }
  function scan(mode:TraceMode,asReader=reader) {
    const request:TraceRequest={...target,mode,reader:asReader}
    void send({action:'scan',request})
  }
  useEffect(()=>{
    if (!stale) scan(initial??'before',false)
    return ()=>{
      ++counter.current
      if (pending.current) void host.current.evidence?.({action:'cancel',session:pending.current})
      pending.current=undefined
    }
  },[target.source,target.line,target.start,target.end,initial,stale])
  function visit(p:EvidenceText,revise=false) {
    if(page) void send({action:'check',session:page.session},()=>onVisit(p,revise))
  }
  function link({passage:p,label}:TraceLink,i:number) {
    return <button key={i} disabled={disabled} type="button" className="trace-link" onClick={()=>visit(p)}>
      <span>{label} · {location(p)}</span>
      <span>{p.text}</span>
    </button>
  }
  function card(n:TraceNote,i:number) {
    return <article key={i} className={'trace-card '+n.state}>
      <small>{sourceNames[n.source]} · {labels[n.state]} · {location(n.target)}</small>
      <blockquote>{n.target.text}</blockquote>
      <p>{n.reason}</p>
      {n.links.map(link)}
      <div className="trace-actions">
        <button type="button" disabled={disabled} onClick={()=>visit(n.target)}>回到原文</button>
        {n.state!=='supported' && <>
          <button type="button" disabled={disabled} onClick={()=>void send({action:'mute',session:page!.session,index:i})}>保留原文</button>
          <button type="button" className="trace-primary" disabled={disabled} onClick={()=>visit(n.target,true)}>只改这一处</button>
        </>}
      </div>
    </article>
  }
  const s=page?.summary
  const report=page?.report
  const preview=page?.preview
  const supported=s?.notes.filter(n=>n.state==='supported')??[]
  const count=(s?.notes.length??0)-supported.length
  return <div ref={root} className="assistant-body trace-pane" role="tabpanel" aria-label="查依据">
    <div className="trace-bar">
    <div className="trace-actions trace-modes" role="group" aria-label="查证范围">
      {(Object.keys(choices) as TraceMode[]).map(key=>
        <button type="button" key={key} disabled={disabled} aria-pressed={mode===key} onClick={()=>scan(key)}>{choices[key]}</button>)}
    </div>
    <div className="trace-actions">
      <label>核对视角 <select aria-label="核对视角" value={reader?'reader':'character'} disabled={disabled}
        onChange={e=>scan(mode,e.target.value==='reader')}>
        <option value="character">人物当时</option><option value="reader">读者已读</option>
      </select></label>
      <button type="button" disabled={disabled} onClick={()=>scan(mode)}>重新查找</button>
    </div>
    </div>
    {stale && <p role="alert" className="assistant-warn">原文有变化，请回到正文重新选取。</p>}
    {message && <p role="status" className="assistant-warn">{message}</p>}
    {busy && !stale && <div className="trace-actions" role="status">
      {running==='audit'?<>正在等待确认或核对回执…
        <button type="button" onClick={()=>page && void send({action:'cancel',session:page.session})}>停止核对</button></>:'正在核对当前书稿…'}
    </div>}
    {page && s && !stale && <>
      <div className="trace-summary">
        <strong>{count?'本页 '+count+' 处待核':'本页暂无待核项'}</strong>
        <span>{s.focus?location(s.focus):'从 '+s.chapters+' 章整理 '+s.fragments+' 个公开片段'}
          {' · '}{reader?'按行文顺序对读':'按行文顺序和故事时点核对'}</span>
      </div>
      {report && <p role="status" className="assistant-hint">
        助手回执通过原句核对 {report.received} / {report.planned} 批，涉及 {report.checked} 个片段、{report.claims} 条解读。
        {report.skipped>0 && '预算不足跳过 '+report.skipped+' 个片段。'}{report.reason}
      </p>}
      {s.notes.map((n,i)=>n.state!=='supported' && card(n,i))}
      {!!supported.length && <details>
        <summary>有引文的解读 · {supported.length}</summary>
        {s.notes.map((n,i)=>n.state==='supported' && card(n,i))}
      </details>}
      {(!!s.more || !!page.offset) && <div className="trace-actions">
        {page.offset>0 && <button type="button" disabled={disabled}
          onClick={()=>void send({action:'page',session:page.session,offset:Math.max(0,page.offset-40)})}>上一页</button>}
        {s.more>0 && <button type="button" disabled={disabled}
          onClick={()=>void send({action:'page',session:page.session,offset:page.offset+40})}>还有 {s.more} 条</button>}
      </div>}
      {s.focus && <button className="trace-focus" type="button" disabled={busy} onClick={()=>visit(s.focus!)}>
        <small>{mode==='after'?'从这处看后文':'当前原文'} · {location(s.focus)}</small>
        <span>{s.focus.text}</span>
      </button>}
      <section className="trace-review">
        <p className="assistant-hint">本机查找不外发。原句能定位，含义仍需判断。</p>
        {!preview && <div className="trace-actions">
          <button type="button" disabled={disabled} className="trace-primary"
            onClick={()=>void send({action:'prepare',session:page.session,offset:0})}>预览核对材料</button>
          {report?.next!==undefined && report.next>0 && <button type="button" disabled={disabled}
            onClick={()=>void send({action:'prepare',session:page.session,offset:report.next!})}>预览下一组</button>}
        </div>}
        {preview && <>
          <p>本组 {preview.prompts.length} 批，包含 {preview.checked} / {preview.total} 个待核片段，材料约 {preview.tokens} 个词元。
            {preview.skipped>0 && '有 '+preview.skipped+' 个片段超出预算。'}
            {preview.omitted>0 && '因预算省略了 '+preview.omitted+' 处随附材料。'}
            {preview.next!==undefined && '其余片段分组核对。'}</p>
          {preview.prompts.map((p,i)=><details key={i} open={preview.prompts.length===1||undefined}>
            <summary>第 {i+1} 批原文与要求</summary>
            <pre tabIndex={0}>{p}</pre>
          </details>)}
          {preview.prompts.length===0 && <p>当前范围没有可提交的片段。请改选较短的正文或切换范围。</p>}
          {!page.routes.length && !!preview.prompts.length && <p>{bridge.native?
            '当前没有可用的外发通道。请在写作设置中核对助手和后台权限。':'浏览器预览仅在本机查找，连接助手请使用桌面扩展。'}</p>}
          <div className="trace-actions">
            {!!preview.prompts.length && page.routes.map(route=>
              <button type="button" className="trace-primary" disabled={disabled} key={route}
                onClick={()=>void send({action:'audit',session:page.session,preview:preview.id,route})}>请{routes[route]}只读核对…</button>)}
            {preview.next!==undefined && <button type="button" disabled={disabled}
              onClick={()=>void send({action:'prepare',session:page.session,offset:preview.next!})}>查看下一组</button>}
            {preview.offset>0 && <button type="button" disabled={disabled}
              onClick={()=>void send({action:'prepare',session:page.session,offset:0})}>回到首组</button>}
          </div>
        </>}
      </section>
      {!!s.leads.length && <section className="trace-leads">
        <strong>相关原文 · {s.leads.length}</strong>
        {s.leads.map(link)}
      </section>}
      <details><summary>本机记录{s.muted>0?' · 已保留 '+s.muted+' 处':''}</summary>
        <p>核对回执和保留记录仅用于本书当前剧情线。恢复提醒会取消这里所有的保留记录。</p>
        <div className="trace-actions">
          <button type="button" disabled={disabled} onClick={()=>void send({action:'restore',session:page.session})}>恢复提醒</button>
          {confirmClear?<><button type="button" disabled={disabled}
            onClick={()=>void send({action:'forget',session:page.session})}>确认清空核对与保留记录</button>
            <button type="button" onClick={()=>setConfirmClear(false)}>取消</button></>:
            <button type="button" disabled={disabled} onClick={()=>setConfirmClear(true)}>清空记录…</button>}
        </div>
      </details>
    </>}
  </div>
}
