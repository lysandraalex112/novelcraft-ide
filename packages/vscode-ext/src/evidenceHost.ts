import { randomUUID } from 'node:crypto'
import { window, type Memento } from 'vscode'
import {
  EvidenceDesk, EvidenceIndex, changedEvidencePoints, learnSavedChanges, predictAuthorIntent,
  readEvidenceMemory, readLearning, requestCandidateWithStatus,
  resemblesCredential, reviewEvidence, revisionTicketDigest, styleRequest,
  type AuthorOperation, type EvidenceAction, type EvidenceBook, type EvidenceResult,
  type StyleAction, type TraceRequest, type TraceRoute,
} from '../../core/src/index'
import type { TraceHint } from '../../shared/evidenceProtocol'
import type { AuthorDefaults } from '../../shared/authorProfile'
import type { BackgroundQueue } from './backgroundQueue'
import type { TicketConsent } from './ticketConsent'
import { requestSubscriptionCandidate } from './subscription'

type Configuration=Parameters<typeof requestCandidateWithStatus>[0]
type Environment={
  bookKey:string
  root:string
  source:string
  state:Memento
  branch():string
  book():EvidenceBook
  revision():string
  version():number
  ready():boolean
  defaults():AuthorDefaults|undefined
  custom():Promise<Configuration|undefined>
  customAvailable():boolean
  subscription:boolean
  consent:TicketConsent
  queue:BackgroundQueue
}

const hash=revisionTicketDigest
const unready:EvidenceResult={status:'stale',message:'请在当前书稿中完成输入并等待同步后重试。'}
type Edit={request:TraceRequest; seed?:string; version:number; branch:string}

export function createEvidenceHost(env:Environment) {
  const scope=()=>({bookKey:hash(env.bookKey),branch:env.branch()})
  const key=(kind:'style'|'evidence')=>'novelcraft.'+kind+'.v1.'+hash(JSON.stringify(scope()))
  const read=()=>env.state.get(key('evidence'))
  const learning=()=>readLearning(env.state.get(key('style')),scope())
  const routes=():TraceRoute[]=>{
    const d=env.defaults()
    if (!env.ready() || !d || d.channel==='offline' || d.ticketPolicy==='localOnly') return []
    return d.channel==='custom' ? (env.customAvailable()?['custom']:[]) : (env.subscription?['subscription']:[])
  }
  let edit:Edit|undefined
  let operations:AuthorOperation[]=[]
  const record=(action:AuthorOperation['action'],target:string)=>{
    operations=[...operations,{...scope(),action,target}].slice(-5)
  }
  const point=(p:{source:string;line:number})=>JSON.stringify([p.source,p.line])
  const desk=new EvidenceDesk({
    nonce:randomUUID,hash,read,routes,
    budget:()=>env.defaults()?.tokenBudget??4800,
    snapshot() {
      if (!env.ready()) throw Error()
      return {book:env.book(),source:env.source,scope:env.revision()}
    },
    seed(q) {
      return q.mode==='after' && edit?.version===env.version() && edit.branch===env.branch() &&
        edit.request.source===q.source && edit.request.line===q.line?edit.seed:undefined
    },
    async write(memory) {
      if (!env.ready()) throw Error()
      await env.state.update(key('evidence'),memory.notes.length||memory.muted.length?memory:undefined)
    },
    async approve(route,preview) {
      const branch=env.branch()
      const revision=env.revision()
      const config=route==='custom'?await env.custom():undefined
      if (!routes().includes(route) || (route==='custom' && !config) || revision!==env.revision() ||
        preview.prompts.some(p=>resemblesCredential(p)||(config && p.includes(config.key)))) return
      const permission=env.consent.request({route,book:env.bookKey,branch,url:config?.url,model:config?.model},'askEveryTime')
      const ready=()=>permission.valid() && env.ready() && env.revision()===revision && env.branch()===branch
      const target=config?new URL(config.url).host:'Antigravity 订阅助手'
      const detail=[
        '本次只读核对 '+preview.checked+' 个片段，共 '+preview.prompts.length+' 次请求，材料约 '+preview.tokens+' 个词元。',
        config?'使用 '+config.model+'，每次最多生成 2048 个词元，可能产生费用。':
          '占用订阅额度。客户端可能加载全局规则和插件或保留会话记录，实际用量可能高于材料估算。',
        '核对结果和引文仅在本机工作区保存，可在“查依据”清空。不会改写书稿，也不会自动续发下一页。',
        ...preview.prompts.map((p,i)=>'第 '+(i+1)+' 批\n'+p),
      ].join('\n\n')
      const confirm='核对所列材料'
      if (!ready() || await window.showWarningMessage('将所列材料交给「'+target+'」核对？',
          {modal:true,detail},confirm)!==confirm || !ready()) return
      return (batch,signal,unchanged)=>env.queue.runReadOnly({
        root:env.root,branch,signal,route,ready,
        // The periodic cancellation watch is cheap. Re-read the full allowed
        // book at dispatch, at the CLI handshake and again on arrival.
        execute:(abort,valid)=>config
          ?requestCandidateWithStatus(config,batch.prompt,valid()&&unchanged(),abort,fetch,'audit')
          :requestSubscriptionCandidate(batch.prompt,abort,()=>valid()&&unchanged(),'audit'),
      })
    },
  })
  return {
    async handle(action:EvidenceAction,version:number):Promise<EvidenceResult> {
      if (action.action==='cancel') return desk.handle(action)
      if(!env.ready() || version!==env.version()) return unready
      if(action.action==='scan') record('lookup',point(action.request))
      const reply=await desk.handle(action)
      if (action.action==='mute' && reply.status==='ready') record('dismiss',point(reply.request))
      return env.ready() && env.version()===version?reply:unready
    },
    async style(request:StyleAction,paragraphs:readonly string[],version:number) {
      if (!env.ready() || version!==env.version() || request.location.source!==env.source) return
      const last=learning()
      const {result,state}=styleRequest(last,scope(),env.source,paragraphs,env.defaults()?.template??'novel',request)
      if (last!==state) await env.state.update(key('style'),request.action==='reset'?undefined:state)
      if (env.ready() && version===env.version()) return result
    },
    learn(before:readonly string[],after:readonly string[],source=env.source,origin:'manual'|'edited'='manual') {
      if (!env.ready() || env.defaults()?.template==='academic') return
      const old=learning()
      if (!old.enabled) return
      const next=learnSavedChanges(old,scope(),source,before,after,origin)
      if (next!==old) void env.state.update(key('style'),next).then(undefined,()=>{})
    },
    hint(before:readonly string[],after:readonly string[],book:EvidenceBook):TraceHint|undefined {
      if (!env.ready()) return
      const changes=changedEvidencePoints(env.source,before,after)
      edit=undefined
      if(!changes.length) return
      const version=env.version()
      const branch=env.branch()
      const index=new EvidenceIndex(book)
      const memory=readEvidenceMemory(read())
      for(const {request,seed} of changes) {
        const event={...scope(),action:'edit' as const,target:point(request)}
        try {index.focus(request)} catch {continue}
        for(const mode of ['after','before'] as const) {
          const q={...request,mode}
          const summary=reviewEvidence(index,q,memory,hash,{seed:mode==='after'?seed:undefined})
          const concerns=summary.notes.filter(n=>n.state!=='supported').map(n=>point(n.target))
          if(!concerns.length) continue
          const guess=predictAuthorIntent({...scope(),enabled:true,authorized:true,typing:false,
            operations:[...operations,event],target:event.target,concerns})
          if (guess.action!=='lookup') continue
          const note=summary.notes.find(n=>point(n.target)===guess.target && n.state!=='supported')
          if(!note) continue
          record('edit',event.target)
          edit={request,seed,branch,version}
          return {request:q,version,text:note.target.title+' · 第 '+(note.target.line+1)+' 段可回查'}
        }
      }
      record('edit',point(changes[0].request))
      edit={...changes[0],branch,version}
    },
    close() {desk.close();edit=undefined;operations=[]},
  }
}
