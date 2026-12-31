import { protectedParagraphs } from './authorPrivacy'
import { cleanEvidenceText, evidenceSignal, type TraceRequest } from './evidenceSearch'

export type EvidenceChange = { request: TraceRequest; seed?: string }

// Use unchanged, unique paragraphs to align separate edits without allocating
// a paragraph-by-paragraph diff matrix on every pause. Only local retrieval
// sees seed. A caller must check the document version before using this list.
export function changedEvidencePoints(source:string,before:readonly string[],after:readonly string[]): EvidenceChange[] {
  let first=0
  while (first<before.length && before[first]===after[first]) first++
  let oldEnd=before.length
  let newEnd=after.length
  if(first===oldEnd && first===newEnd) return []
  while (oldEnd>first && newEnd>first && before[oldEnd-1]===after[newEnd-1]) {oldEnd--;newEnd--}
  const positions=(rows:readonly string[],stop:number)=>{
    const map=new Map<string,number>()
    for(let i=first;i<stop;i++) map.set(rows[i],map.has(rows[i])?-1:i)
    return map
  }
  const oldIndex=positions(before,oldEnd)
  const newIndex=positions(after,newEnd)
  const oldPrivate=protectedParagraphs(before)
  const newPrivate=protectedParagraphs(after)
  const edits:{priority:number;change:EvidenceChange}[]=[]
  const visible=(i:number)=>!!after[i] && !newPrivate.has(i) && cleanEvidenceText(after[i])
  let left=first, right=first
  function gap(a:number,b:number) {
    const count=Math.max(a-left,b-right)
    for(let i=0;i<count;i++) {
      const deleted=right+i>=b
      const line=deleted?[b,b-1,b+1].find(visible):right+i
      if(line===undefined || !visible(line)) continue
      const current=after[line]
      const prior=left+i<a && !oldPrivate.has(left+i)?before[left+i]:undefined
      if(prior===current || (deleted && !prior)) continue
      // An exact move isn't a deletion. Do not treat a private span becoming
      // hidden as if the author had revoked a public narrative fact.
      const old=prior && !newIndex.has(prior) && cleanEvidenceText(prior)?prior:undefined
      if(!old && (deleted || oldIndex.has(current))) continue
      let offset=0
      if(!deleted && old) while(offset<Math.min(current.length,old.length) && current[offset]===old[offset]) offset++
      const start=Math.max(0,Math.min(current.length-1600,offset-600))
      const end=Math.min(start+1600,current.length)
      const text=current.slice(start,end)
      if(!cleanEvidenceText(text)) continue
      const seed=old?.slice(Math.max(0,offset-600),Math.max(0,offset-600)+1200)
      const priority=Number(evidenceSignal(text))*2+Number(!!seed && evidenceSignal(seed))
      edits.push({priority,change:{seed,request:{source,line,start,end,mode:'after'}}})
    }
    left=a+1
    right=b+1
  }
  for (let i=first;i<newEnd;i++) {
    const j=oldIndex.get(after[i])
    if (j!==undefined && j>=left && newIndex.get(after[i])===i) gap(j,i)
  }
  gap(oldEnd,newEnd)
  return edits.sort((a,b)=>b.priority-a.priority).slice(0,8).map(e=>e.change)
}
