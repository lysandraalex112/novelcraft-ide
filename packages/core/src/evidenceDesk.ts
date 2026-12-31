import { type AuditBatch, type AuditPlan, planEvidenceAudit, verifyEvidenceReply } from './evidenceAudit'
import { type EvidenceBook, type EvidenceText, EvidenceIndex, type TraceRequest, precedes } from './evidenceSearch'
import { type EvidenceDigest, type EvidenceMemory, type TraceSummary, emptyEvidenceMemory, muteTrace,
  readEvidenceMemory, recalledClaims, rememberClaims, reviewEvidence } from './evidenceReview'

export type TraceRoute='subscription'|'custom'
export type EvidenceAction=
  | {action:'scan'; request:TraceRequest}
  | {action:'prepare'; session:string; offset:number}
  | {action:'audit'; session:string; preview:string; route:TraceRoute}
  | {action:'mute'; session:string; index:number}
  | {action:'page'; session:string; offset:number}
  | {action:'check'|'restore'|'forget'|'cancel'; session:string}

export type TracePreview = {
  id:string
  prompts:string[]
  tokens:number
  skipped:number
  omitted:number
  checked:number
  total:number
  offset:number
  next?:number
}
export type TraceReport={
  received:number
  sent:number
  planned:number
  claims:number
  checked:number
  skipped:number
  next?:number
  reason?:string
}
export type EvidencePage={
  status:'ready'
  session:string
  request:TraceRequest
  summary:TraceSummary
  offset:number
  routes:TraceRoute[]
  preview?:TracePreview
  report?:TraceReport
}
export type EvidenceResult=EvidencePage | {status:'stale'|'unavailable'|'cancelled'; message:string}
export type EvidenceSnapshot={book:EvidenceBook; scope:string; source?:string}
type Ticket = {preview:TracePreview; batches:AuditBatch[]}
type Run = {session:string; snapshot:string; index:EvidenceIndex; req:TraceRequest;
  seed?:string; page:EvidencePage; ticket?:Ticket; journal:string}
export type EvidenceCall=(batch:AuditBatch,signal:AbortSignal,unchanged:()=>boolean)=>Promise<{
  text?:string; errorCategory?:string
}>
export type EvidenceHost={
  snapshot():EvidenceSnapshot
  hash:EvidenceDigest
  nonce():string
  read():unknown
  write(memory:EvidenceMemory):Promise<void>
  routes():TraceRoute[]
  budget():number
  seed?(request:TraceRequest):string|undefined
  approve?(route:TraceRoute,preview:TracePreview):Promise<EvidenceCall|undefined>
}

function summarize(plan:AuditPlan,offset:number,id:string):TracePreview {
  return {id,prompts:plan.batches.map(b=>b.prompt),tokens:plan.tokens,
    skipped:plan.skipped,omitted:plan.batches.reduce((n,b)=>n+b.omitted,0),
    checked:plan.batches.reduce((n,b)=>n+b.targets.length,0),total:plan.targets,offset,next:plan.nextOffset}
}
const stale=():EvidenceResult=>({status:'stale',message:'稿件、依据或授权已有变化，请重新查找。'})
const cancelled=():EvidenceResult=>({status:'cancelled',message:'已停止本轮核对。已送出的内容无法收回，不会自动重发。'})
const unavailable=(message:string):EvidenceResult=>({status:'unavailable',message})

/** Per editing view. A page has no authority over the filesystem. Only this
 * host-held snapshot can mint a one-use read request or a dismissal. */
export class EvidenceDesk {
  private active?:Run
  private running?:AbortController
  constructor(private readonly host:EvidenceHost) {}
  close() {
    this.running?.abort()
    this.active=undefined
  }
  private digest(snapshot:unknown) { return this.host.hash(JSON.stringify(snapshot)) }
  private current(run:Run) {
    return this.active===run && this.digest(this.host.snapshot())===run.snapshot &&
      this.digest(readEvidenceMemory(this.host.read()))===run.journal
  }
  private refresh(run:Run,memory:EvidenceMemory,offset=0,report?:TraceReport):EvidencePage {
    const summary=reviewEvidence(run.index,run.req,memory,this.host.hash,{offset,seed:run.seed})
    run.ticket=undefined
    run.page={status:'ready',session:this.host.nonce(),request:run.req,summary,offset,
      routes:this.host.routes(),report}
    run.session=run.page.session
    return run.page
  }
  async handle(action:EvidenceAction):Promise<EvidenceResult> {
    try {
      return structuredClone(await this.process(action))
    } catch {
      return unavailable('未能核对这处原文。请选取一段不含私注的正文，确认书稿可用后重试。')
    }
  }
  private async process(a:EvidenceAction):Promise<EvidenceResult> {
    if (a.action==='cancel') {
      if (this.active?.session!==a.session) return stale()
      this.running?.abort()
      return cancelled()
    }
    if (this.running) return unavailable('还有一轮正在核对，请等待或先停止。')
    const h=this.host
    const memory=readEvidenceMemory(h.read())
    if (a.action==='scan') {
      this.active=undefined
      const snap=h.snapshot()
      const req=structuredClone(a.request)
      if (snap.source!==undefined && snap.source!==req.source) return stale()
      const index=new EvidenceIndex(snap.book)
      if (!index.rows.some(p=>p.source===req.source)) return unavailable('这一章还没有可查的公开正文。')
      const seed=h.seed?.(req)
      const summary=reviewEvidence(index,req,memory,h.hash,{seed})
      const session=h.nonce()
      const page:EvidencePage={status:'ready',session,request:req,summary,offset:0,routes:h.routes()}
      this.active={session,index,req,page,snapshot:this.digest(snap),seed,journal:this.digest(memory)}
      return page
    }
    const r=this.active
    if (!r || r.session!==a.session || !this.current(r)) return stale()
    if (a.action==='check') return r.page
    if (a.action==='page') return this.refresh(r,memory,a.offset,r.page.report)
    if (a.action==='prepare') {
      const preferred:EvidenceText[]=[]
      const focus=r.page.summary.focus
      if (focus) for (const note of recalledClaims(r.index,r.req,memory,h.hash)) {
        if (r.req.mode==='after') {
          if(precedes(focus,note.target,true)) {
            // Only cite the indexed row. Recalled excerpts share a temporary id.
            const row=r.index.rows.find(p=>p.source===note.target.source && p.line===note.target.line &&
              p.start<=note.target.start && p.end>=note.target.end)
            if (row) preferred.push(row)
          }
        } else for(const link of note.links) {
          const x=link.passage
          const rows=x.entryIndex===undefined?r.index.rows:r.index.sources
          const row=rows.find(p=>p.source===x.source && p.line===x.line && p.start<=x.start &&
            p.end>=x.end && p.text.slice(x.start-p.start,x.end-p.start)===x.text)
          if(row && precedes(row,focus,!!r.req.reader)) preferred.push(row)
        }
      }
      const plan=planEvidenceAudit(r.index,r.req,h.budget(),{seed:r.seed,preferred,maxBatches:6,offset:a.offset})
      const preview=summarize(plan,a.offset,h.nonce())
      r.ticket={preview,batches:plan.batches}
      r.page={...r.page,preview}
      return r.page
    }
    const controller=new AbortController()
    this.running=controller
    try {
      if (a.action==='audit') {
        const ticket=r.ticket
        r.ticket=undefined
        r.page={...r.page,preview:undefined}
        if (!ticket || ticket.preview.id!==a.preview || !ticket.batches.length ||
            !h.routes().includes(a.route) || !h.approve) return stale()
        const call=await h.approve(a.route,structuredClone(ticket.preview))
        if (!call || controller.signal.aborted) return cancelled()
        const unchanged=()=>!controller.signal.aborted && this.current(r) && h.routes().includes(a.route)
        const {skipped,next,offset}=ticket.preview
        const report:TraceReport={received:0,sent:0,planned:ticket.batches.length,checked:0,claims:0,skipped,next}
        for(const batch of ticket.batches) {
          if (!unchanged()) return controller.signal.aborted?cancelled():stale()
          report.sent++
          const reply=await call(batch,controller.signal,unchanged)
          if (!unchanged()) return controller.signal.aborted?cancelled():stale()
          if (reply.errorCategory || !reply.text) {
            report.reason='没有收到完整回执，可能已占用额度。已停下，不会自动重发。'
            break
          }
          const result=verifyEvidenceReply(batch,reply.text)
          if (!result.ok) { report.reason=result.message; break }
          report.received++
          report.checked+=batch.targets.length
          report.claims+=result.claims.length
          rememberClaims(r.index,memory,batch,result.claims,h.hash)
        }
        if (report.reason) report.next=offset+report.checked
        if (report.received) {
          if (!unchanged()) return stale()
          await h.write(memory)
          r.journal=this.digest(memory)
          if (!this.current(r)) return stale()
        }
        return this.refresh(r,memory,0,report)
      }
      if (a.action==='mute') {
        const note=r.page.summary.notes[a.index]
        if (!note) return stale()
        muteTrace(r.index,memory,note,h.hash)
      } else if (a.action==='restore') memory.muted=[]
      else Object.assign(memory,emptyEvidenceMemory())
      await h.write(memory)
      r.journal=this.digest(memory)
      if (!this.current(r)) return stale()
      return this.refresh(r,memory)
    } finally { this.running=undefined }
  }
}
