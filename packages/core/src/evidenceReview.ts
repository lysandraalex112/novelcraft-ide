import { analyzeResearchClaims } from './researchAudit'
import { cleanEvidenceText, EvidenceIndex, potentialConflict, removedOrigin, precedes, premiseCues, sameEvidence,
  type EvidenceLocation, type EvidenceText, type TraceRequest } from './evidenceSearch'
import type { AuditBatch, ReadingClaim } from './evidenceAudit'
import { isRecord, type Chapter } from './types'

export type TraceLink = { passage: EvidenceText; label: string }
export type TraceNote = {
  target: EvidenceText
  source: 'local' | 'assistant' | 'research' | 'changed'
  state: 'ask' | 'supported' | 'open'
  reason: string
  links: TraceLink[]
}
export type TraceSummary = {
  focus?: EvidenceText
  notes: TraceNote[]
  leads: TraceLink[]
  muted: number
  more: number
  chapters: number
  fragments: number
}

export type EvidenceDigest = (value:string)=>string
type Stamped = { point:EvidenceLocation; version:string; quote:string; card:boolean }
type SavedClaim = {
  target:Stamped; routes:Stamped[][]; against:Stamped[]; other:Stamped[]
  verdict:ReadingClaim['verdict']; why:string; reader:boolean; vicinity:string
  lostParent?:true
}
export type EvidenceMemory = { notes:SavedClaim[]; muted:string[] }
export const emptyEvidenceMemory = ():EvidenceMemory=>({notes:[],muted:[]})

export function isLocation(x:unknown):x is EvidenceLocation & Record<string, unknown> {
  const natural=(n:unknown):n is number=>Number.isSafeInteger(n)&&typeof n==='number'&&n>=0
  return isRecord(x) && typeof x.source==='string' && !!x.source && natural(x.line) &&
    natural(x.start) && natural(x.end) && x.end>x.start
}
export function isEvidenceText(x:unknown):x is EvidenceText {
  return isLocation(x) && isRecord(x) && typeof x.id==='string' && typeof x.text==='string' && typeof x.title==='string' &&
    Number.isSafeInteger(x.order) && Number.isFinite(x.time) &&
    (x.entryIndex===undefined || (Number.isSafeInteger(x.entryIndex) && Number(x.entryIndex)>=0)) &&
    x.text.length===x.end-x.start && cleanEvidenceText(x.text)
}
export function readEvidenceMemory(raw:unknown):EvidenceMemory {
  const str=(s:unknown):s is string=>typeof s==='string' && cleanEvidenceText(s) && s.length<=1024
  const valid=(v:unknown)=>isRecord(v) && isLocation(v.point) && str(v.version) && str(v.quote) &&
    v.quote.length===v.point.end-v.point.start && typeof v.card==='boolean'
  const list=(v:unknown)=>Array.isArray(v) && v.length<=8 && v.every(valid)
  const saved=(v:unknown):v is SavedClaim=>isRecord(v) && valid(v.target) && str(v.why) && str(v.vicinity) &&
    (v.lostParent===undefined || v.lostParent===true) &&
    typeof v.reader==='boolean' && (v.verdict==='ask'||v.verdict==='open'||v.verdict==='supported') &&
    Array.isArray(v.routes) && v.routes.length<=6 && v.routes.every(r=>list(r) && r.length>0) &&
    list(v.against) && list(v.other) && (v.verdict!=='supported'||v.routes.length>0)
  if (!isRecord(raw) || !Array.isArray(raw.notes) || !Array.isArray(raw.muted)) return emptyEvidenceMemory()
  return {notes:raw.notes.slice(-80).filter(saved),muted:raw.muted.slice(-240).filter(str)}
}

function point({source,line,start,end}:EvidenceLocation) { return {source,line,start,end} }
const overlaps=(a:EvidenceLocation,b:EvidenceLocation)=>
  a.source===b.source && a.line===b.line && a.start<b.end && b.start<a.end

function rowVersion(index:EvidenceIndex, p:EvidenceText, hash:EvidenceDigest) {
  const ch=index.book.chapters[p.order]
  return hash(JSON.stringify(p.entryIndex===undefined ?
    [p.source,p.order,p.time,ch?.id,ch?.pov,ch?.paragraphs[p.line]] :
    [p.source,p.order,p.time,index.book.entries[p.entryIndex]]))
}
function stamp(index:EvidenceIndex,p:EvidenceText,hash:EvidenceDigest):Stamped {
  return {point:point(p),version:rowVersion(index,p,hash),quote:p.text,card:p.entryIndex!==undefined}
}
function resolve(index:EvidenceIndex,s:Stamped,hash:EvidenceDigest):EvidenceText|undefined {
  const {source,line,start,end}=s.point
  if (s.card) {
    const rows=index.sources.filter(p=>p.source===source && p.start<=start && p.end>=end &&
      p.text.slice(start-p.start,end-p.start)===s.quote && rowVersion(index,p,hash)===s.version)
    if (rows.length!==1) return
    return {...rows[0],start,end,text:s.quote}
  }
  // Permit paragraphs to move after an insertion, but only when the complete
  // paragraph and its coordinates within it still match, with a unique owner.
  function at(n:number) {
    try {
      const p=index.focus({source,line:n,start,end})
      if (p.text===s.quote && rowVersion(index,p,hash)===s.version) return p
    } catch { /* A deleted or concealed target cannot be resolved here. */ }
  }
  const exact=at(line)
  const chapter=index.book.chapters.find(c=>c.sourcePath===source)
  if (exact && chapter) {
    // An identical insertion at the old line must not silently inherit an
    // existing interpretation. A target can be checked again in the editor.
    const raw=chapter.paragraphs[line]
    return chapter.paragraphs.indexOf(raw)===chapter.paragraphs.lastIndexOf(raw)?exact:undefined
  }
  let found:EvidenceText|undefined
  for (let i=0;chapter && i<chapter.paragraphs.length;i++) {
    if (chapter.paragraphs[i].slice(start,end)!==s.quote) continue
    const candidate=at(i)
    if (candidate && found) return
    if (candidate) found=candidate
  }
  return found
}
function nearbyEvidence(index:EvidenceIndex,p:EvidenceText,reader:boolean) {
  const local=index.search(p,{reader,limit:12,includeNearby:false}).map(x=>x.passage)
  const previous=index.previous(p)
  if (previous) local.unshift(previous)
  const refs=index.references(p,6)
  return [...local,...refs]
}
function vicinity(index:EvidenceIndex,p:EvidenceText,reader:boolean,hash:EvidenceDigest) {
  return hash(JSON.stringify(nearbyEvidence(index,p,reader).map(r=>[r.source,r.line,rowVersion(index,r,hash)])))
}

/** Replace only claims whose target was actually checked, including a later
 * empty answer. A failed batch can neither clear old questions nor add facts. */
export function rememberClaims(index:EvidenceIndex,memory:EvidenceMemory,batch:AuditBatch,claims:ReadingClaim[],hash:EvidenceDigest) {
  const bind=(p:EvidenceText)=>stamp(index,p,hash)
  const saved=claims.map(c=>({
    target:bind(c.target),routes:c.routes.map(path=>path.map(bind)),against:c.against.map(bind),other:c.other.map(bind),
    verdict:c.verdict,why:c.why,reader:batch.reader,vicinity:vicinity(index,c.target,batch.reader,hash),
  }))
  const previous=memory.notes.filter(c=>c.reader!==batch.reader ||
    !batch.targets.some(p=>overlaps(resolve(index,c.target,hash)??c.target.point,p)))
  const retained=previous.concat(saved).slice(-80)
  // Evicting an upstream reading or receiving an empty answer must not turn a
  // formerly conditional downstream reading into an unconditional one.
  const removed=memory.notes.filter(c=>!retained.includes(c) && !saved.some(n=>
    n.reader===c.reader && sameEvidence(n.target.point,c.target.point) && n.target.version===c.target.version &&
      n.verdict===c.verdict && n.vicinity===c.vicinity && !c.lostParent &&
      JSON.stringify([n.routes,n.against,n.other])===JSON.stringify([c.routes,c.against,c.other])))
  memory.notes=retained.map(c=>{
    if (c.lostParent || !previous.includes(c) || !removed.length) return c
    const depended=c.routes.some(route=>route.some(s=>!s.card && removed.some(old=>
      old.reader===c.reader && overlaps(s.point,old.target.point))))
    return depended?{...c,lostParent:true}:c
  })
}

function inRange(req:TraceRequest,target:EvidenceText,upstream:Stamped[]) {
  switch(req.mode) {
    case 'before':return overlaps(target,req)
    case 'after':return upstream.some(s=>s.point.source===req.source && s.point.line===req.line)
    case 'chapter':return target.source===req.source
    case 'book':return true
  }
}

/** Re-evaluate all previously observed paths against this exact book snapshot.
 * An alternative can survive a missing path. A fresh, unrelated document cannot
 * become a proof just because it matches the same search terms. */
export function recalledClaims(index:EvidenceIndex,req:TraceRequest,memory:EvidenceMemory,hash:EvidenceDigest) {
  const result:TraceNote[]=[]
  const all=memory.notes.filter(c=>c.reader===!!req.reader)
  const memo=new Map<Stamped,EvidenceText|undefined>()
  const resolveOnce=(s:Stamped)=>{
    if(!memo.has(s)) memo.set(s,resolve(index,s,hash))
    return memo.get(s)
  }
  const position=(s:Stamped)=>resolveOnce(s)??s.point
  const parents=(p:Stamped)=>all.filter(c=>overlaps(position(c.target),position(p)))
  const evaluated=new Map<SavedClaim,boolean>()
  const refreshed=new Map<SavedClaim,boolean>()
  const unchanged=(c:SavedClaim,p:EvidenceText)=>{
    if(!refreshed.has(c)) refreshed.set(c,!c.lostParent && c.vicinity===vicinity(index,p,c.reader,hash))
    return refreshed.get(c)!
  }
  const sufficient=(c:SavedClaim):boolean=>{
    if (evaluated.has(c)) return evaluated.get(c)!
    evaluated.set(c,false) // also fails closed on a cyclic or corrupt stored path
    const p=resolveOnce(c.target)
    // A surviving alternative is useful for inspection. After a route has
    // changed it needs rechecking before downstream claims rely on it.
    const valid=!!p && c.verdict==='supported' && unchanged(c,p) &&
      c.routes.every(r=>r.every(x=>intact(x,p))) && c.other.every(x=>!!resolveOnce(x))
    evaluated.set(c,valid)
    return valid
  }
  const intact=(leaf:Stamped,target:EvidenceText):boolean=>{
    const original=resolveOnce(leaf)
    return !!original && precedes(original,target,!!req.reader) && parents(leaf).every(sufficient)
  }
  const related=new Set<SavedClaim>()
  if (req.mode==='after') {
    const downstream=new Map<SavedClaim,Set<SavedClaim>>()
    for(const c of all) for (const s of [...c.routes.flat(),...c.against,...c.other]) {
      const p=position(s)
      if (!s.card && p.source===req.source && p.line===req.line) related.add(c)
      for (const parent of parents(s)) {
        const children=downstream.get(parent)??new Set()
        children.add(c)
        downstream.set(parent,children)
      }
    }
    // Newly introduced evidence has no stored edge. Check the changed
    // paragraph against each live target's current retrieval neighbourhood.
    for(const c of all) {
      if(related.has(c)) continue
      const target=resolveOnce(c.target)
      if(target && !unchanged(c,target) && nearbyEvidence(index,target,c.reader).some(p=>
        p.entryIndex===undefined && p.source===req.source && p.line===req.line)) related.add(c)
    }
    for (const c of related) for (const d of downstream.get(c)??[]) related.add(d)
  }
  for (const c of all) {
    const target=resolveOnce(c.target)
    if (!target || !(req.mode==='after'?related.has(c):inRange(req,target,[]))) continue
    const live=c.routes.filter(r=>r.every(s=>intact(s,target)))
    const links:TraceLink[]=[]
    let lost=0
    const add=(items:Stamped[],label:string)=>{
      for(const item of items) {
        const passage=resolveOnce(item)
        if (passage && precedes(passage,target,!!req.reader)) links.push({passage,label})
        else lost++
      }
    }
    live.forEach((path,i)=>add(path,'依据 '+(i+1)))
    add(c.against,'相反记载')
    add(c.other,'另一种解释')
    const changed=lost>0 || live.length<c.routes.length || !unchanged(c,target)
    if (changed) {
      const remaining=live.length>0 && c.verdict==='supported' && live.length<c.routes.length
      result.push({target,source:'changed',state:'open',links,reason:remaining
        ?'一条依据有变，仍有其他原文可读。请判断剩余依据能否独立说明这一点。'
        :'相关原文或上游依据已有变化。上次判断已停用，请按新稿回查。'})
    } else result.push({target,source:'assistant',state:c.verdict,reason:c.why,links})
  }
  return result
}

export function noteKey(index:EvidenceIndex,note:TraceNote,hash:EvidenceDigest) {
  const {target}=note
  return hash(JSON.stringify([index.book.branch,point(target),rowVersion(index,target,hash),target.text,
    note.source,note.state,vicinity(index,target,false,hash),
    note.links.map(({passage:p})=>[p.source,p.line,p.text,rowVersion(index,p,hash)])]))
}
export function muteTrace(index:EvidenceIndex,memory:EvidenceMemory,note:TraceNote,hash:EvidenceDigest) {
  memory.muted=[...new Set([...memory.muted,noteKey(index,note,hash)])].slice(-240)
}

function researchNotes(index:EvidenceIndex,ch:EvidenceIndex['book']['chapters'][number],order:number,range?:EvidenceLocation) {
  if (!ch.sourcePath) return []
  const chapter:Chapter={header:'',beat:'',dismissed:[],...ch}
  const findings=analyzeResearchClaims(chapter,index.book.entries,{currentBranch:index.book.branch,allChapters:index.book.chapters})
  const notes:TraceNote[]=[]
  for(const issue of findings) {
    const position={source:ch.sourcePath,line:issue.line,start:issue.start,end:issue.end}
    if (range && !overlaps(position,range)) continue
    let target:EvidenceText
    try { target=index.focus(position) } catch { continue }
    if (target.text!==issue.quote) continue
    const links:TraceLink[]=[]
    for (const e of issue.evidence) {
      if (!e.sourcePath || e.entryIndex===undefined || !cleanEvidenceText(e.quote) || !cleanEvidenceText(e.label)) continue
      links.push({label:'核对来源',passage:{id:'D'+links.length,source:e.sourcePath,entryIndex:e.entryIndex,
        line:0,start:0,end:e.quote.length,order,time:target.time,title:e.label,text:e.quote}})
    }
    notes.push({target,reason:issue.reason,source:'research',state:'ask',links})
  }
  return notes
}

export function reviewEvidence(index:EvidenceIndex,req:TraceRequest,memory:EvidenceMemory,hash:EvidenceDigest,
  options:{seed?:string;offset?:number}={}):TraceSummary {
  const focus=req.mode==='before' || req.mode==='after' ? index.focus(req):undefined
  const notes=recalledClaims(index,req,memory,hash)
  const leads:TraceLink[]=[]
  const {entries,chapters}=index.book
  const addLocal=(p:EvidenceText,hits:ReturnType<EvidenceIndex['search']>)=>{
    if (req.reader) return
    for (const c of potentialConflict(p,hits)) {
      if (notes.some(n=>overlaps(n.target,c.target) && n.source==='assistant')) continue
      notes.push({target:c.target,source:'local',state:'ask',reason:c.kind==='origin'?
        '前文可能未取得所说的来源。先核对来历，动作本身还可能有别的依据。':
        '前文有不同的知情线索，请区分人物和读者掌握的内容。',
        links:[{passage:c.denial,label:'前文线索'}]})
    }
  }
  if(focus) {
    const after=req.mode==='after'
    const hits=index.search(focus,{after,reader:req.reader,limit:16,seed:options.seed})
    if (!after) {
      addLocal(focus,hits)
      for (const passage of index.references(focus)) leads.push({passage,label:'相关资料'})
    }
    for(const hit of hits) {
      leads.push({passage:hit.passage,label:hit.reason})
      if (after && hit.rank>0) {
        const links=index.search(hit.passage,{reader:req.reader})
        if (links.some(h=>overlaps(h.passage,focus))) addLocal(hit.passage,links)
        if (!req.reader && options.seed) for(const target of removedOrigin(hit.passage,focus,options.seed,links)){
          if (!notes.some(n=>overlaps(n.target,target))) notes.push({
            target,source:'changed',state:'open',reason:'改前的来源线索可能已删去。请确认这几字还有没有别的依据。',
            links:[{passage:focus,label:'改动附近'}],
          })
        }
      }
    }
  } else if (index.hasDenial && !req.reader) {
    for (const p of index.rows) {
      if (req.mode==='chapter' && req.source!==p.source) continue
      if (premiseCues(p.text).some(c=>c.kind!=='repeat')) addLocal(p,index.search(p,{reader:req.reader,limit:12,evidenceOnly:true}))
    }
  }
  if (req.mode!=='after' && entries.length) chapters.forEach((ch,i)=>{
    if (req.mode==='book'||ch.sourcePath===req.source) notes.push(...researchNotes(index,ch,i,focus))
  })
  const all=notes.filter((n,i)=>notes.findIndex(m=>sameEvidence(m.target,n.target) && m.reason===n.reason)===i)
  const visible=memory.muted.length?all.filter(n=>!memory.muted.includes(noteKey(index,n,hash))):all
  visible.sort((a,b)=>Number(a.state==='supported')-Number(b.state==='supported')||a.target.order-b.target.order||
    a.target.line-b.target.line||a.target.start-b.target.start)
  const start=options.offset??0
  return {focus,notes:visible.slice(start,start+40),leads,muted:all.length-visible.length,
    more:Math.max(0,visible.length-start-40),chapters:chapters.length,fragments:index.rows.length}
}
