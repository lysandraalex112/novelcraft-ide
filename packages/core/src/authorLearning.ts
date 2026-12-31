import { authorStyleAdvice, observeAuthorChanges, type AuthorScope, type AuthorStyleAdvice,
  type AuthorStyleObservation } from './authorAdaptation'
import { type EvidenceLocation } from './evidenceSearch'
import { privateSpans, resemblesCredential } from './authorPrivacy'
import { validAuthorKey } from './authorIntent'
import { isRecord } from './types'

export type AuthorLearning={enabled:boolean; observations:AuthorStyleObservation[]}
export type StyleAction={action:'advice'|'enable'|'disable'|'reset'|'sample'; location:EvidenceLocation; instruction:string}
export type StyleResult=AuthorStyleAdvice & {enabled:boolean; count:number; message?:string}
export function readLearning(raw:unknown,scope:AuthorScope):AuthorLearning {
  const empty:AuthorLearning={enabled:false,observations:[]}
  if (!isRecord(raw)||typeof raw.enabled!=='boolean'||!Array.isArray(raw.observations)) return empty
  const observations:AuthorStyleObservation[]=[]
  for(const item of raw.observations.slice(-160)) {
    if (!isRecord(item)||item.bookKey!==scope.bookKey||item.branch!==scope.branch||
      !validAuthorKey(item.source)||item.source.length>1024||
      (item.origin!=='manual'&&item.origin!=='final'&&item.origin!=='edited')||
      (item.scene!=='叙述'&&item.scene!=='对白'&&item.scene!=='含掩饰用语的叙述'&&item.scene!=='含坦白用语的叙述')||
      !isRecord(item.signals)) continue
    const signals:AuthorStyleObservation['signals']={}
    for (const key of ['emotion','transition','emphasis','rhythm','quotes'] as const) {
      const x=item.signals[key]
      if (x===1||x===0||x===-1) signals[key]=x
    }
    if (Object.keys(signals).length) observations.push({...scope,source:item.source,origin:item.origin,scene:item.scene,signals})
  }
  return {enabled:raw.enabled,observations}
}

export function learnSavedChanges(state:AuthorLearning,scope:AuthorScope,source:string,before:readonly string[],
  after:readonly string[],origin:'manual'|'edited'='manual'):AuthorLearning {
  if (!state.enabled) return state
  const changes=observeAuthorChanges({...scope,source,origin,before,after})
  if (!changes.length) return state
  const keys=new Set(changes.map(c=>c.source))
  return {enabled:true,observations:state.observations.filter(x=>!keys.has(x.source)).concat(changes).slice(-160)}
}

export function styleRequest(state:AuthorLearning,scope:AuthorScope,source:string,paragraphs:readonly string[],
  template:'novel'|'academic',request:StyleAction):{state:AuthorLearning; result:StyleResult} {
  const {location:{line,start,end},action,instruction}=request
  const current=paragraphs[line]
  let message:string|undefined
  const available=request.location.source===source && typeof current==='string' && end<=current.length &&
    start>=0 && end>start && !privateSpans(paragraphs).has(line) && !resemblesCredential(current)
  const key=JSON.stringify([source,line])
  if (action==='reset') {
    state={enabled:false,observations:[]}
    message='已关闭并清空本书当前剧情线的写法记录。'
  } else if (action==='disable') {
    state={...state,enabled:false}
    message='已暂停学习，也不再使用已有记录。'
  } else if(template!=='novel') message='考据写作不应用小说写法。'
  else if (action==='enable') {
    state={...state,enabled:true}
    message='从下次手动改稿保存起，记录可比较的写法。'
  } else if (!available) message='请选取不含私注的正文。'
  else if (action==='sample' && state.enabled) {
    const sample=observeAuthorChanges({...scope,source,origin:'final',after:paragraphs}).find(o=>o.source===key)
    if (!sample) message='本段没有可可靠统计的句长或引号用法，未记录。'
    else if (state.observations.some(o=>o.source===key && o.origin!=='final')) message='这段已有手改记录，优先保留手改。'
    else {
      state={enabled:true,observations:[...state.observations.filter(o=>o.source!==key),sample].slice(-160)}
      message='已记录这段定稿的写法。只在其他段落参考。'
    }
  }
  const advice=authorStyleAdvice({...scope,template,mode:'compose',source:key,
    enabled:state.enabled && available,text:available?current.slice(start,end):'',instruction,observations:state.observations})
  return {state,result:{...advice,enabled:state.enabled,count:state.observations.length,message}}
}
