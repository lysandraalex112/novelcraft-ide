import { useState } from 'react'
import type { Chapter, Passage, ResearchEvidence, ResearchFinding } from '../../core/src/browser'
import { reviewResearchEdits, type ResearchEdit } from '../../core/src/researchRevision'
import type { HostBridge } from './bridge/hostBridge'
import './researchReview.css'

type ReviewBridge = Pick<HostBridge, 'entries' | 'rawBranch' | 'currentBranch' | 'chapterTimes' |
  'allChapters' | 'chapters' | 'openDefinition' | 'openDataWorkbench'>

export type ResearchReviewProps = { chapter?: Chapter; bridge?: ReviewBridge }
type Change = Pick<ResearchEdit, 'line' | 'start'> & { from: string; to: string; baselineMode: boolean }
type Candidate = ResearchReviewProps & (
  | { items: readonly Change[]; draft?: string }
  | { passage: Passage; draft: string }
)

const labels: Record<ResearchFinding['kind'], string> = {
  source: '出处', locator: '版本与定位', quotation: '引文', measurement: '数值', unit: '单位',
  condition: '测量条件', comparison: '比较', causality: '归因', significance: '统计检验', scope: '适用范围',
}

function project(bridge: ReviewBridge, props: Candidate) {
  const catalog = 'passage' in props || !bridge.chapterTimes?.length ? bridge.allChapters?.() ?? bridge.chapters() : []
  const allChapters = bridge.chapterTimes?.length ? bridge.chapterTimes.map(t => ({
    id: t.chapterId, title: t.chapterTitle, sourcePath: t.sourcePath, storyTime: t.storyTime,
  })) : catalog
  const scope = { currentBranch: bridge.rawBranch ?? bridge.currentBranch, allChapters }
  if ('passage' in props) {
    const { passage: p, draft } = props
    const matches = catalog.filter(ch => ch.sourcePath === p.source)
    if (matches.length > 1) return
    // The native host may only have shared the selected sentence for another chapter.
    // In that case the review uses the supplied sentence and its own time, never the open chapter.
    const source = matches[0]
    const ch: Chapter = source ? { ...source, header: '', dismissed: [] } : {
      id: p.source, title: p.title, header: '', beat: '', dismissed: [], sourcePath: p.source, paragraphs: [p.text],
    }
    const edit = { line: source ? p.line : 0, start: source ? p.start : 0,
      current: p.text, original: p.text, proposed: draft }
    return reviewResearchEdits(ch, [edit], bridge.entries, scope)
  }
  if (!props.chapter) return
  const edits = props.items.map((item): ResearchEdit => ({
    line: item.line, start: item.start, original: item.from,
    current: item.baselineMode ? item.to : item.from,
    proposed: props.draft ?? item.to,
  }))
  return reviewResearchEdits(props.chapter, edits, bridge.entries, scope)
}

function Evidence({ bridge, source }: { bridge: ReviewBridge; source: ResearchEvidence }) {
  const [stale, setStale] = useState(false)
  const index = source.entryIndex
  const entry = index === undefined ? undefined : bridge.entries[index]
  const branch = bridge.rawBranch ?? bridge.currentBranch
  const open = entry && index !== undefined && bridge.openDefinition ? () => bridge.openDefinition?.(index) :
    entry?.dataBindings?.length && bridge.openDataWorkbench ? () => bridge.openDataWorkbench?.() : undefined
  return (
    <div className="claim-evidence">
      <span>{source.label}</span>
      <q>{source.quote}</q>
      {open && <button type="button" disabled={stale} onClick={() => {
        if (index === undefined || bridge.entries[index] !== entry || (bridge.rawBranch ?? bridge.currentBranch) !== branch) {
          setStale(true)
          return
        }
        open()
      }}>{stale ? '资料已变，请重新核对' : bridge.openDefinition ? '打开资料' : '查看实验数据'}</button>}
    </div>
  )
}

/** This panel is advisory. It owns neither the draft nor the accept, edit or reject actions. */
export function ResearchReview(props: Candidate) {
  const { bridge } = props
  if (!bridge) return null
  const findings = project(bridge, props)
  if (!findings?.length) return null
  const fresh = findings.filter(item => item.state === 'new').length
  const remaining = findings.length - fresh
  const showLine = 'items' in props && props.items.length > 1
  return (
    <details className="claim-review">
      <summary>考据待核{fresh > 0 && ' · 新增 ' + fresh + ' 处'}{remaining > 0 && ' · 原有 ' + remaining + ' 处'}</summary>
      <div className="claim-list">
        <small>按本书当前资料比对，结论由你判断。</small>
        {findings.map(f => (
          <div className="claim-review-row" key={[f.line, f.start, f.end, f.kind, f.state].join('-')}>
            <div>
              <strong>{f.state === 'new' ? '新增' : '仍需核对'} · {labels[f.kind]}</strong>
              {showLine && <span>第 {f.line + 1} 段</span>}
            </div>
            <mark>{f.quote}</mark> {f.reason}
            {f.evidence.length > 0 && (
              <details>
                <summary>回看依据</summary>
                {f.evidence.map((e, i) => (
                  <Evidence key={[e.sourcePath, e.entryIndex, i].join('-')} bridge={bridge} source={e}/>
                ))}
              </details>
            )}
          </div>
        ))}
      </div>
    </details>
  )
}
