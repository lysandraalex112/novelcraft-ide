import { useEffect, useRef, useState } from 'react'
import type { EvidenceLocation, StyleAction, StyleResult } from '../../core/src/browser'
import type { HostBridge } from './bridge/hostBridge'

export function WritingPreference({bridge,location,instruction,selected,choose,disabled}:{
  bridge:HostBridge; location:EvidenceLocation; instruction:string; selected:string; choose(prompt:string):void; disabled:boolean
}) {
  const [state,set]=useState<StyleResult>()
  const [open,toggle]=useState(false)
  const [waiting,busy]=useState(false)
  const [reset,confirm]=useState(false)
  const [failed,fail]=useState(false)
  const sequence=useRef(0)
  const ask=async(action:StyleAction['action'])=>{
    const id=++sequence.current
    busy(true)
    confirm(false)
    if(action!=='advice') choose('')
    const next=await bridge.style?.({location,instruction,action}).catch(()=>undefined)
    if (id!==sequence.current) return
    if(next?.prompt!==selected || !next?.enabled) choose('')
    set(next)
    fail(!next)
    busy(false)
  }
  useEffect(()=>{
    confirm(false)
    busy(false)
    if (!open || disabled) return
    busy(true)
    const id=setTimeout(()=>void ask('advice'),180)
    return ()=>{clearTimeout(id);sequence.current++}
  },[open,disabled,location.source,location.line,location.start,location.end,instruction])
  const blocked=disabled||waiting
  return <details className="trace-writing" onToggle={e=>toggle(e.currentTarget.open)}>
    <summary>参考我的写法{selected?' · 已用于本次':state?.enabled?' · 学习中':''}</summary>
    <p>只在本书当前剧情线学习。保存时统计可比较的手改，或手动选用整段定稿。不记录原句，直接采纳不计入手改。</p>
    {failed && <p role="alert">当前写法记录不可用，请等正文同步后再试。</p>}
    {state && <>
      {state.message && <p role="status">{state.message}</p>}
      {state.enabled && <>
        <small>本机已记录 {state.count} 段，不用本段推断自身写法。</small>
        {state.prompt?<div>
          <p>{state.reasons.join('')}</p>
          <label><input type="checkbox" checked={!!selected && selected===state.prompt} disabled={blocked}
            onChange={e=>choose(e.target.checked?state.prompt:'')}/> 随本次要求附上这条建议</label>
          <blockquote>{state.prompt}</blockquote>
        </div>:<p>没有适合本段的稳定偏好，按本次要求处理。</p>}
      </>}
      <div className="trace-actions">
        {state.enabled && <button type="button" disabled={blocked} onClick={()=>void ask('sample')}>把整段作为定稿范例</button>}
        <button type="button" disabled={blocked}
          onClick={()=>void ask(state.enabled?'disable':'enable')}>{state.enabled?'暂停学习':'开启本机学习'}</button>
        {state.count>0 && (reset?<><button type="button" disabled={blocked}
          onClick={()=>void ask('reset')}>确认关闭并清空</button>
          <button type="button" onClick={()=>confirm(false)}>取消</button></>:
          <button type="button" disabled={blocked} onClick={()=>confirm(true)}>清空记录…</button>)}
      </div>
    </>}
  </details>
}
