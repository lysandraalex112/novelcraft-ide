import { isRecord } from '../core/src/types'
import { isEvidenceText, isLocation } from '../core/src/evidenceReview'
import { cleanEvidenceText } from '../core/src/evidenceSearch'
import type { EvidenceAction, EvidenceResult } from '../core/src/evidenceDesk'
import type { StyleAction, StyleResult } from '../core/src/authorLearning'
import type { TraceRequest } from '../core/src/evidenceSearch'

export type TraceHint={request:TraceRequest; text:string; version:number}
const natural=(x:unknown)=>typeof x==='number' && Number.isSafeInteger(x) && x>=0
const clean=(x:unknown):x is string=>typeof x==='string' && x.length<2048 && cleanEvidenceText(x)
const only=(x:Record<string,unknown>,...keys:string[])=>Object.keys(x).every(k=>keys.includes(k))
const point=['source','line','start','end']
export function isTraceRequest(x:unknown):x is TraceRequest {
  return isLocation(x) && clean(x.source) && only(x,...point,'mode','reader') &&
    (x.mode==='before'||x.mode==='after'||x.mode==='chapter'||x.mode==='book') &&
    (x.reader===undefined||typeof x.reader==='boolean')
}
export function isEvidenceAction(x:unknown):x is EvidenceAction {
  if (!isRecord(x)) return false
  if (x.action==='scan') return only(x,'action','request') && isTraceRequest(x.request)
  if (!clean(x.session) || x.session.length>128) return false
  const shape=(...extra:string[])=>only(x,'action','session',...extra)
  switch (x.action) {
    case 'audit': return shape('preview','route') && clean(x.preview) && (x.route==='custom'||x.route==='subscription')
    case 'mute': return shape('index') && natural(x.index)
    case 'prepare': case 'page': return shape('offset') && natural(x.offset)
    case 'check': case 'restore': case 'forget': case 'cancel': return shape()
    default: return false
  }
}
export function isStyleAction(x:unknown):x is StyleAction {
  return isRecord(x) && only(x,'action','location','instruction') &&
    (x.action==='advice'||x.action==='enable'||x.action==='disable'||x.action==='reset'||x.action==='sample') &&
    isLocation(x.location) && only(x.location,...point) && clean(x.location.source) &&
    typeof x.instruction==='string' && x.instruction.length<=4096
}
export function isStyleResult(x:unknown):x is StyleResult {
  return isRecord(x) && natural(x.count) && typeof x.enabled==='boolean' && typeof x.prompt==='string' &&
    typeof x.scene==='string' && Array.isArray(x.reasons) && x.reasons.every(clean) &&
    (x.message===undefined || clean(x.message))
}
const link=(x:unknown)=>isRecord(x) && isEvidenceText(x.passage) && clean(x.label)
const note=(x:unknown)=>isRecord(x) && isEvidenceText(x.target) && clean(x.reason) &&
  (x.source==='assistant'||x.source==='local'||x.source==='changed'||x.source==='research') &&
  (x.state==='ask'||x.state==='supported'||x.state==='open') && Array.isArray(x.links) && x.links.every(link)

export function isEvidenceResult(x:unknown):x is EvidenceResult {
  if (!isRecord(x)) return false
  if (x.status!=='ready') return (x.status==='unavailable'||x.status==='stale'||x.status==='cancelled') && clean(x.message)
  const {summary:s,report:r,preview:p}=x
  return clean(x.session) && isTraceRequest(x.request) && natural(x.offset) &&
    Array.isArray(x.routes) && x.routes.every(r=>r==='custom'||r==='subscription') &&
    isRecord(s) && Array.isArray(s.notes) && s.notes.length<=40 && s.notes.every(note) &&
    Array.isArray(s.leads) && s.leads.every(link) && (s.focus===undefined||isEvidenceText(s.focus)) &&
    [s.muted,s.more,s.chapters,s.fragments].every(natural) &&
    (r===undefined || (isRecord(r) && [r.sent,r.received,r.claims,r.planned,r.checked,r.skipped].every(natural) &&
      (r.next===undefined||natural(r.next)) && (r.reason===undefined||clean(r.reason)))) &&
    (p===undefined || (isRecord(p) && clean(p.id) && Array.isArray(p.prompts) && p.prompts.length<=6 &&
      p.prompts.every(t=>typeof t==='string' && cleanEvidenceText(t)) &&
      [p.tokens,p.skipped,p.omitted,p.checked,p.total,p.offset].every(natural) && (p.next===undefined||natural(p.next))))
}
