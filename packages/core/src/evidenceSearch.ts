import { privateSpans, publicSegments, resemblesCredential, withoutAuthorNotes } from './authorPrivacy'
import { splitSentences } from './diff'
import { isBranchCompatible, lookupChapterRef, resolveChapterTimeline } from './timeline'
import type { Chapter, Entry } from './types'

export type EvidenceChapter = Pick<Chapter, 'id' | 'title' | 'paragraphs' | 'sourcePath' | 'storyTime' | 'pov'>
export type EvidenceBook = { chapters: readonly EvidenceChapter[]; entries: readonly Entry[]; branch: string }
export type EvidenceLocation = { source: string; line: number; start: number; end: number }
export type EvidenceText = EvidenceLocation & {
  id: string
  title: string
  text: string
  order: number
  time: number
  entryIndex?: number
}
export type TraceMode = 'before' | 'after' | 'chapter' | 'book'
export type TraceRequest = EvidenceLocation & { mode: TraceMode; reader?: boolean }
export type TraceHit = { passage: EvidenceText; reason: string; rank: number }

export function sameEvidence(a: EvidenceLocation, b: EvidenceLocation) {
  return a.source === b.source && a.line === b.line && a.start === b.start && a.end === b.end
}
export function precedes(a: EvidenceText, b: EvidenceText, reader = false) {
  if (b.entryIndex !== undefined) return false
  if (!reader && a.time > b.time) return false
  if (a.entryIndex !== undefined) return a.order <= b.order
  return a.order < b.order || (a.order === b.order &&
    (a.line < b.line || (a.line === b.line && a.end <= b.start)))
}
export function cleanEvidenceText(s: string) {
  return !!s.trim() && !resemblesCredential(s) && !/<!--\s*@note:|[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s)
}

const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })
const lowValue = /^(?:这个|那个|什么|他们|我们|自己|一个|已经|没有|只是|就是|还是|一下|起来|出去|进来|时候|然后|可以|现在|因为|于是|所以|这里|那里|怎么|如果|东西|她们|觉得|知道|说道|原来|那些|这些)$/
const independent = /[\p{Script=Han}a-z0-9]/u
// Keep single-character names of physical sources searchable when they occur
// between different verbs or locatives. Never match the first syllable of
// words such as 信任, 信号, 发信人, 书法. The keys are only retrieval hints.
const carrier = /(?<![相置迷确自征威诚坚取])信(?!号|息|任|用|件箱|念|心|贷|访|奉|徒|条|赖|仰|口|手|服|誉|托|箱|纸|人|物)|册(?!封|数)|(?<![看念读])书(?!法|架|店|桌|房|包|画|生|面|名|商|院)/gu
function carriers(s:string) {
  return new Set(Array.from(s.matchAll(carrier),m=>m[0]))
}

// Index surface forms as well as overlapping Han pairs. A new proper name need
// not be in either the dictionary or a hand-maintained character card.
function terms(text: string) {
  const set = new Set<string>()
  const normalized = text.normalize('NFKC').toLowerCase()
  for (const source of carriers(normalized)) set.add('@'+source)
  for (const {segment, isWordLike} of segmenter.segment(normalized)) {
    if (isWordLike && segment.length > 1 && segment.length <= 40 && !lowValue.test(segment)) set.add(segment)
  }
  let prev = ''
  for (const char of normalized) {
    if (!independent.test(char)) { prev = ''; continue }
    if (prev && !/[的了在是有就又也还把着过来去会一这那他她或和与]/u.test(prev + char)) set.add(prev + char)
    prev = char
  }
  return set
}

const channel = /(?:依照|按照|照着|按着|依着|据说|依从|遵照|照|按|从|根据|凭着|遵循|依循|循着|听从|遵从)[^，。；？！、“”「」\s]{1,15}?(?:所说|记载|标注|所写|学来|学会|叮嘱|吩咐|嘱咐|指示|约定|安排|提示|命令|交代|写|记|说|教|标|画|讲|读到|看到)(?:过|给[他她我]|好|着|下|明|出|来|了)?的?/gu
const priorAct = /(?:又一次|再次|照旧|再度|第二次|重新|又(?=把|将)|一如往常)/gu
const realization = /(?:(?:顿时|立刻|马上|立即|终于|突然|早就|早已|一下子|这才|可算|便|就)?(?:明白|认出|看懂|听懂|知晓|懂得|想起|认得|记得|断定|确信|知道|猜出|意识到))/gu
const negate = /(?:不|没|未|无从|并非|从没|从未|无法|难以|未必|不曾|不太|假装|装作|假称|似乎|仿佛|说谎|谎称|也许|可能|或许|不知道|要是|倘若|如果|并不是)[^，。！？；]{0,5}$/
const denyingSource = /(?:不曾|没(?:有|能|来得及)?|未(?:能|曾)?|并未|从未|还不|不再|压根没|无从|无法|不知道|不认得|没法)[^，。；？！\n]{0,7}(?:拆|打开|读|翻|看|听|学|记|接到|收到|弄懂|见过|知道|理解|认|得知|参加|告诉|说过)|(?:一眼|一字|一声|一页|一行)[^，。；？！]{0,4}(?:没|未)|不认识|不认得|全然不知|毫不知情|一无所知|忘得|失忆|忘了|未拆|未读/u
const teaching = /(?:亲口|告诉|告知|说给|嘱咐|叮[嘱咛]|交代|教[给会过他她我了]|指点|示范|演示|当面|低声说|提醒|讲解|学会|记住|读完|看完|读到|看见|打开|拆开|翻开|背熟|抄下|认出|想起|看过|读过|听说|得知|听到|说[道过]|转告|告诫|知道了|明白了)/u

export type PremiseCue = { start: number; text: string; kind: 'origin' | 'repeat' | 'knowledge' }
export function evidenceSignal(text:string) {
  return denyingSource.test(text) || teaching.test(text) || premiseCues(text).length>0
}
export function premiseCues(text:string): PremiseCue[] {
  const cues: PremiseCue[] = []
  for (const [re,kind] of [[channel,'origin'],[realization,'knowledge'],[priorAct,'repeat']] as const) {
    for (const m of text.matchAll(re)) {
      const left = text.slice(Math.max(0,m.index-12),m.index)
      if (negate.test(left) || /(?:“[^”]*|「[^」]*)$/.test(text.slice(0,m.index)) ||
        /[？?]/.test(text.slice(m.index).split(/[。！；]/,1)[0])) continue
      // A surname or a name ending the same way as the preposition can mask it.
      const extra = m[0][0] === m[0][1] && /[照按]/.test(m[0][0]) ? 1 : 0
      cues.push({start:m.index+extra,text:m[0].slice(extra),kind})
    }
  }
  return cues.sort((a,b)=>a.start-b.start)
}

function* chunks(text:string) {
  if (text.length <= 440) { yield {start:0,text}; return }
  let start = 0
  for (const sentence of splitSentences(text)) {
    if (sentence.end-start > 440 && sentence.start>start) {
      yield {start,text:text.slice(start,sentence.start)}
      start = sentence.start
    }
    while (sentence.end-start > 480) {
      let split = start+440
      if (/[\uDC00-\uDFFF]/.test(text[split])) split--
      yield {start,text:text.slice(start,split)}
      start=split
    }
  }
  if (start<text.length) yield {start,text:text.slice(start)}
}

export function excerpt(part: EvidenceText, relative: number, text: string): EvidenceText {
  const start=part.start+relative
  return {...part,start,end:start+text.length,text}
}

function originWords(cue:PremiseCue) {
  const medium=cue.text.replace(/^(?:依照|按照|照着|按着|依着|据说|依从|遵照|照|按|从|根据|凭着|遵循|依循|循着|听从|遵从)/u,'')
    .replace(/(?:所说|记载|标注|所写|学来|学会|叮嘱|吩咐|嘱咐|指示|约定|安排|提示|命令|交代|写|记|说|教|标|画|讲|读到|看到)(?:过|给[他她我]|好|着|下|明|出|来|了)?的?$/u,'')
    .replace(/(?:当中|上面|里面|里头|里|中|内|上|的)$/u,'')
    .replace(/^(?:那|这|一)[份本册封张则卷篇条]/u,'')
  const keys=[...terms(medium)].filter(k=>!k.startsWith('@'))
  const generic=/^(?:信|书|册子?|信件)$/u.test(medium) ? [...carriers(medium)] : []
  return (s:string)=>keys.some(k=>s.includes(k)) || generic.some(k=>carriers(s).has(k))
}

// Abstain when two explicit, short subject phrases disagree. A pronoun or
// missing subject remains unresolved and never establishes who knew a fact.
function subjectBefore(prefix:string) {
  const words=prefix.split(/[，。；！：“”]/u).at(-1)?.trim()
    .replace(/(?:从来|从|一直|始终|根本|并|竟|也|却|就|还|从前|之前|那天|昨天|后来|曾经|曾|早已|已经|终于|亲手|亲眼|只|又|再|才|都|正|仍然|仍|便|压根)+$/u,'')??''
  if (!/^\p{Script=Han}{2,4}$/u.test(words) || /[他她它你我谁有要把将再不没未的来]/.test(words)) return
  return words
}

function differentSubject(actor:string|undefined,s:string) {
  if (!actor || s.includes(actor)) return false
  const pos=s.search(/(?:没|未|不曾|不认|读过|看过|看完|见过|读完|拆开|打开|收到|听过|学会|知道|得知|听见|看到|读到)/u)
  const other=pos>0 && subjectBefore(s.slice(0,pos))
  return !!other && actor!==other
}

// A source lead is an invitation to read the original, never an established
// causal link. This cheap detector intentionally abstains on most sentences.
export function potentialConflict(target:EvidenceText, hits:readonly TraceHit[]) {
  const cues = premiseCues(target.text)
  const earlier = hits.map(h=>h.passage).filter(p=>precedes(p,target) && p.entryIndex === undefined)
    .sort((a,b)=>b.order-a.order||b.line-a.line||b.start-a.start)
  return cues.flatMap(cue=>{
    if (cue.kind==='repeat') return []
    const actor=subjectBefore(target.text.slice(0,cue.start))
    const keys=cue.kind==='knowledge'?[...terms(target.text.slice(cue.start+cue.text.length))]
      .filter(k=>!k.startsWith('@') && !/^(?:原来|怎么|什么|那个|那些|已经)$/u.test(k)):[]
    const related=cue.kind==='origin'?originWords(cue):(s:string)=>keys.some(k=>s.includes(k))
    const denial=earlier.find(p=>(denyingSource.test(p.text)||teaching.test(p.text)) &&
      related(p.text) && !differentSubject(actor,p.text))
    if (!denial || !denyingSource.test(denial.text)) return []
    return [{target:excerpt(target,cue.start,cue.text),denial,kind:cue.kind}]
  })
}

/** A removal is not a denial. Use the removed public wording only to locate a
 * question. Neither the deleted text nor a synthetic negation becomes evidence. */
export function removedOrigin(target:EvidenceText,origin:EvidenceText,old:string,hits:readonly TraceHit[]) {
  if (!precedes(origin,target) || !cleanEvidenceText(old) || !teaching.test(old) ||
      denyingSource.test(old) || old===origin.text) return []
  return premiseCues(target.text).flatMap(cue=>{
    if(cue.kind!=='origin') return []
    const actor=subjectBefore(target.text.slice(0,cue.start))
    const related=originWords(cue)
    const matches=(s:string)=>related(s)&&!differentSubject(actor,s)
    if (!matches(old)) return []
    if ((matches(origin.text) && (teaching.test(origin.text)||denyingSource.test(origin.text))) ||
        hits.some(({passage:p})=>matches(p.text)&&teaching.test(p.text)&&!denyingSource.test(p.text))) return []
    return [excerpt(target,cue.start,cue.text)]
  })
}

type Indexed = { row:EvidenceText; words: Set<string>; evidence:boolean }
const unavailable = '未能唯一定位这处原文。请回到正文重新选取。'
const tag = (s:string) => withoutAuthorNotes(s).trim().slice(0,120)

/** Construct per authorized book snapshot. Never put a cross-project text index in a global cache. */
export class EvidenceIndex {
  readonly rows: EvidenceText[]=[]
  readonly sources: EvidenceText[]=[]
  private readonly docs: Indexed[]=[]
  private denial=false
  get hasDenial(){return this.denial}
  private readonly postings = new Map<string,number[]>()
  private readonly aliases: {names:string[];order:number;time:number}[]=[]
  private readonly keyed = new Map<string, Indexed[]>()
  private readonly offsets: number[]=[]
  private readonly hidden = new Map<number, ReturnType<typeof privateSpans>>()
  readonly timeline: ReturnType<typeof resolveChapterTimeline>
  readonly book: EvidenceBook
  constructor(book: EvidenceBook) {
    this.book=book
    this.timeline=resolveChapterTimeline([...book.chapters])
    const duplicatePaths = new Set<string>()
    const paths = new Set<string>()
    for (const {sourcePath:s} of book.chapters) {
      if (!s) continue
      if (paths.has(s)) duplicatePaths.add(s)
      paths.add(s)
    }
    book.chapters.forEach((ch, order)=>{
      this.offsets.push(this.rows.length)
      if (!ch.sourcePath || duplicatePaths.has(ch.sourcePath) || !cleanEvidenceText(ch.sourcePath)) return
      const source=ch.sourcePath
      const time=this.timeline.list[order].storyTime
      const title=tag(ch.title)
      if (!cleanEvidenceText(title)) return
      const hidden=privateSpans(ch.paragraphs)
      this.hidden.set(order,hidden)
      let fence = ''
      ch.paragraphs.forEach((raw,line)=>{
        if (/^\s*(?:\x60{3}|~{3})/m.test(raw) || fence) {
          for (const m of raw.matchAll(/^\s*(\x60{3}|~{3})/gm)) {
            if (fence===m[1]) fence=''
            else if (!fence) fence=m[1]
          }
          return
        }
        if (!cleanEvidenceText(withoutAuthorNotes(raw)) || /^\s*<!--/.test(raw) && !raw.includes('-->')) return
        for (const segment of publicSegments(raw.length,hidden.get(line))) {
          for (const chunk of chunks(raw.slice(segment.start,segment.end))) {
            const start = segment.start+chunk.start
            if (!cleanEvidenceText(chunk.text)) continue
            const row = {id:'P'+(this.rows.length+1),source,title,line,start,end:start+chunk.text.length,
              order,time,text:chunk.text}
            this.rows.push(row)
            this.add(row)
          }
        }
      })
    })
    book.entries.forEach((e,entryIndex)=>{
      if (!isBranchCompatible(e.branch,book.branch)) return
      const first=e.availableFromChapter ? lookupChapterRef(this.timeline,e.availableFromChapter).found : undefined
      if (e.availableFromChapter && !first) return
      const order=first?.narrativeIndex ?? -1
      const time=first?.storyTime ?? -Number.MAX_SAFE_INTEGER
      const names=[e.name,...(e.aliases??[])].filter(n=>n && n.length>=2 && cleanEvidenceText(n))
      if (!first && ['source','reference','data','proposition','concept'].includes(e.category??'')===false && !e.timeline?.length) return
      if (names.length>1 && first) this.aliases.push({names,order,time})
      if (!e.sourcePath || !cleanEvidenceText(e.sourcePath) || !cleanEvidenceText(e.name)) return
      const academic = ['source','reference','data','proposition','concept'].includes(e.category??'')
      // Cards without a known point may carry spoilers. Only sourced academic
      // material and static, explicitly introduced cards are projected here.
      if (!academic && (!first || e.timeline?.length)) return
      const material=[e.summary,e.detail,...(e.variants??[]).map(v=>
        [v.id,v.label,v.locus,v.text].filter(Boolean).join(' ')),...(e.dataBindings??[]).map(d=>
        [d.file+'#'+d.key,d.label,d.liveValue??'实测值缺失',d.unit].filter(v=>v!==undefined).join(' '))]
      for (const piece of new Set(material.map(s=>withoutAuthorNotes(s??'').trim()))) {
        if (!cleanEvidenceText(piece)) continue
        for (const {text,start} of chunks(piece)) {
          this.sources.push({id:'R'+(this.sources.length+1),source:e.sourcePath,title:tag(e.name),
            line:0,entryIndex,order,time,start,end:start+text.length,text})
        }
      }
    })
  }
  private add(row:EvidenceText) {
    const key=row.source+'\0'+row.line
    const denied=denyingSource.test(row.text)
    this.denial ||= denied
    const indexed={row,words:terms(row.text),evidence:denied||teaching.test(row.text)}
    const members=this.keyed.get(key)??[]
    members.push(indexed)
    this.keyed.set(key,members)
    for (const term of indexed.words) {
      const list=this.postings.get(term)
      if (list) list.push(this.docs.length)
      else this.postings.set(term,[this.docs.length])
    }
    this.docs.push(indexed)
  }
  focus(loc:EvidenceLocation): EvidenceText {
    const rows=this.keyed.get(loc.source+'\0'+loc.line)??[]
    const base=rows.find(({row})=>row.start<=loc.start && loc.start<row.end)?.row
    if (!base || loc.end<=loc.start || loc.end-loc.start>2400) throw Error(unavailable)
    const ch=this.book.chapters[base.order]
    const text=ch.paragraphs[loc.line].slice(loc.start,loc.end)
    if (text.length!==loc.end-loc.start || !cleanEvidenceText(text) ||
        !publicSegments(ch.paragraphs[loc.line].length,this.hidden.get(base.order)?.get(loc.line))
          .some(seg=>seg.start<=loc.start && seg.end>=loc.end)) throw Error(unavailable)
    return {...base,id:'T',start:loc.start,end:loc.end,text}
  }
  previous(target:EvidenceText): EvidenceText | undefined {
    const get=(n:number)=>this.keyed.get(target.source+'\0'+n)??[]
    const current=get(target.line)
    const start=current.find(({row})=>row.start < target.start && row.end >= target.start)?.row
    if (start && start.text.slice(0,target.start-start.start).trim())
      return {...start,text:start.text.slice(0,target.start-start.start),end:target.start}
    const prev=current.filter(({row})=>row.end<=target.start).at(-1)??get(target.line-1).at(-1)
    return prev?.row
  }
  references(target:EvidenceText, limit=6):EvidenceText[] {
    const cues=terms(target.text)
    return this.sources.filter(s=>precedes(s,target)).map(p=>{
      const entry=this.book.entries[p.entryIndex!]
      const hit=[entry.id,entry.name,...(entry.aliases??[])].some(n=>n && target.text.includes(n))
      let score=hit?15:0
      for (const t of cues) if(p.text.includes(t) || p.title.includes(t)) score+=Math.min(4,t.length)
      return {p,score}
    }).filter(r=>r.score>=4).sort((a,b)=>b.score-a.score).slice(0,limit).map(r=>r.p)
  }
  search(target:EvidenceText, options:{
    after?:boolean; reader?:boolean; limit?:number; seed?:string; includeNearby?:boolean; evidenceOnly?:boolean
  }={}): TraceHit[] {
    const {after=false, reader=false, limit=10, includeNearby=true}=options
    const previous=this.previous(target)
    const query=new Map<string,number>()
    const expand=(s:string,w:number)=>{
      for (const t of terms(s)) query.set(t,Math.max(query.get(t)??0,w))
      for (const {names,order,time} of this.aliases) {
        if (order>target.order || (!reader && time>target.time) || !names.some(n=>s.includes(n))) continue
        for (const v of names) for (const part of terms(v)) query.set(part,Math.max(query.get(part)??0,w*.85))
      }
    }
    expand(target.text,1)
    if (previous) expand(previous.text.slice(-150),.55)
    if (options.seed && cleanEvidenceText(options.seed)) expand(options.seed,.85)
    const scores=new Map<number,number>()
    const count=this.docs.length
    const rank=(t:string,w:number)=>{
      const rows=this.postings.get(t)
      if (!rows || (rows.length>1200 && rows.length>count*.06)) return
      const factor=w*Math.log(1+(count-rows.length+.5)/(rows.length+.5))*(t.length>=3?1.5:1)
      for (const idx of rows) {
        if(options.evidenceOnly && !this.docs[idx].evidence) continue
        const {row,words}=this.docs[idx]
        if (!(after?precedes(target,row,true):precedes(row,target,reader))) continue
        scores.set(idx,(scores.get(idx)??0)+factor/(.85+.15*words.size/48))
      }
    }
    query.forEach((weight,t)=>rank(t,weight))
    const direct=new Set(scores.keys())
    // A second hop finds alternate routes that share a person or object with
    // an earlier lead, even if that character is only a pronoun in the target.
    const top=[...scores].sort((a,b)=>b[1]-a[1]).slice(0,3)
    const secondary=new Set<string>()
    for (const [i] of top) for (const t of this.docs[i].words) {
      const n=this.postings.get(t)?.length??0
      if (n>=2 && n<=Math.max(3,count*.08) && !query.has(t) && secondary.size<42) secondary.add(t)
    }
    for (const t of secondary) rank(t,.22)
    const hits:TraceHit[]=[]
    for (const [idx,score] of scores) {
      const passage=this.docs[idx].row
      if (previous && !after && sameEvidence(passage,previous)) continue
      const signal=after ? premiseCues(passage.text).length>0 : this.docs[idx].evidence
      const rank=score*(signal?1.38:1)
      hits.push({passage,rank,reason:direct.has(idx)?'原文呼应':'关联段落'})
    }
    hits.sort((a,b)=>b.rank-a.rank || Math.abs(a.passage.order-target.order)-Math.abs(b.passage.order-target.order))
    if (!after && includeNearby && previous && precedes(previous,target,reader)) {
      hits.unshift({passage:previous,rank:Number.MAX_SAFE_INTEGER,reason:'紧邻上文'})
    }
    // In a short scene include the remaining context. Do not infer a logical
    // dependency from mere proximity, or treat missing search hits as proof.
    if (includeNearby && hits.length<limit) {
      const low=count<=24 ? 0 : this.offsets[Math.max(0,target.order-1)]??0
      const high=count<=24 ? count : this.offsets[target.order+2]??count
      const seen=new Set(hits.map(h=>h.passage.id))
      for (let i=after?low:high-1; i>=low && i<high; i+=after?1:-1) {
        const passage=this.rows[i]
        if (seen.has(passage.id) || !(after?precedes(target,passage,true):precedes(passage,target,reader))) continue
        const dist=Math.abs(target.order-passage.order)
        if (count>24 && dist>1) continue
        hits.push({passage,rank:0,reason:after?'后文对读':'近处原文'})
        if (hits.length>=limit) break
      }
    }
    const seenText=new Set<string>()
    return hits.filter(h=>{
      const key=h.passage.text.trim()
      if (seenText.has(key) && h.rank===0) return false
      seenText.add(key)
      return true
    }).slice(0,limit)
  }
}
