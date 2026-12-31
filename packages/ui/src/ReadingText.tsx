import { Fragment, memo, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  diffWordTokens, readingMarks, renderLatexToMathML,
  type CitationHit, type DiffToken, type ReadingMark,
} from '../../core/src/browser'

function citationLabel(hit: CitationHit) {
  // Keep the exact identifier, variant and locator. A label is not evidence
  // that the source exists or that a particular edition has been verified.
  const key = hit.targetKey
  if (!key) return hit.raw
  const sign = [key, hit.variantId, hit.locator].filter(Boolean).join(' · ')
  const text = hit.syntax === 'reflink' ? hit.raw.slice(1, hit.raw.indexOf(']'))
    : hit.syntax === 'wikilink' && hit.raw.includes('|') ? hit.raw.slice(hit.raw.indexOf('|')+1,-2)
    : ''
  return (text && text !== key ? text : '') + '〔' + sign + '〕'
}

function mathPreview(tex: string, display: boolean) {
  // Partial input must not disappear or interrupt editing during a keystroke.
  let depth = 0
  for (let i=0; i<tex.length; i++) {
    if (tex[i] === '\\') { i++; continue }
    if (tex[i] === '{' && ++depth > 64) return ''
    if (tex[i] === '}' && --depth < 0) return ''
  }
  if (depth || tex.endsWith('\\')) return ''
  try {
    return renderLatexToMathML(tex, display)
  } catch {
    return ''
  }
}

function printMark(mark: ReadingMark, source: boolean) {
  if (mark.kind === 'quantity') return <span className="reading-quantity">{mark.text}</span>
  if (source) return <code className="reading-source">{mark.text}</code>
  if (mark.kind === 'citation') return <span className="reading-cite" title={mark.text}>{citationLabel(mark.hit)}</span>
  const html = mathPreview(mark.tex, mark.display)
  // Only the XML-escaping offline renderer may produce markup. Raw manuscript
  // text always passes through React's normal text escaping, including fallback.
  return html
    ? <span className={'reading-math' + (mark.display ? ' block' : '')} title={mark.text}
        dangerouslySetInnerHTML={{__html:html}} />
    : <code className="reading-source">{mark.text}</code>
}

type Side = 'delete' | 'insert'
type TextProps = { text: string; source?: boolean; diff?: DiffToken[]; side?: Side }

// Project edits onto each complete source string. An edit inside a formula,
// reference or quantity highlights that entire mark without splitting its syntax.
export const ReadingText = memo(function ReadingText({text, source=false, diff, side}: TextProps) {
  const marks = useMemo(() => readingMarks(text), [text])
  const edits: {start:number; end:number}[] = []
  let offset = 0
  for (const token of diff ?? []) {
    if (token.kind === side) edits.push({start:offset, end:offset+token.text.length})
    if (token.kind === side || token.kind === 'equal') offset += token.text.length
  }
  if (!marks.length && !edits.length) return <>{text}</>

  const nodes: ReactNode[] = []
  let pos = 0, index = 0
  const add = (content:ReactNode, changed:boolean, end:number) => {
    nodes.push(changed
      ? side === 'delete' ? <del key={pos}>{content}</del> : <ins key={pos}>{content}</ins>
      : <Fragment key={pos}>{content}</Fragment>)
    pos = end
    while (index < edits.length && edits[index].end <= pos) index++
  }
  const plainTo = (end:number) => {
    while (pos < end) {
      const edit = edits[index]
      const changed = !!edit && edit.start <= pos
      const stop = edit ? Math.min(end,changed ? edit.end : edit.start) : end
      add(text.slice(pos,stop),changed,stop)
    }
  }
  for (const mark of marks) {
    plainTo(mark.start)
    const end = mark.start + mark.text.length
    add(printMark(mark,source),edits[index]?.start < end,end)
  }
  plainTo(text.length)
  return <>{nodes}</>
})

type ComparisonProps = {
  text: string
  draft: string
  busy: boolean
  source: boolean
  toggleSource(): void
  change(text: string): void
}

export function ReadingComparison({text,draft,busy,source,toggleSource,change}: ComparisonProps) {
  const diff = useMemo(() => text === draft ? undefined : diffWordTokens(text,draft), [text,draft])
  const rich = useMemo(() => [text,draft].some(s => readingMarks(s).some(m => m.kind !== 'quantity')), [text,draft])
  // Keep the native control mounted to preserve composition, selection and local undo.
  // Entering a formula in a plain paragraph never causes the control to collapse.
  const [editing, setEditing] = useState(() => !rich)
  const field = useRef<HTMLTextAreaElement>(null)
  return (
    <section className="reading-comparison" aria-label="修改差异">
      <div className="reading-side original">
        <div className="reading-side-head">
          <small>原文</small>
          {(rich || source) && <button type="button" aria-pressed={source} onClick={toggleSource}>
            {source ? '查看排版' : '查看原码'}
          </button>}
        </div>
        <p><ReadingText text={text} diff={diff} side="delete" source={source}/></p>
      </div>
      <div className="reading-side candidate">
        <div className="reading-side-head">
          <small>候选稿</small>
          <button type="button" aria-expanded={editing} disabled={busy}
            onClick={() => {
              setEditing(!editing)
              if (!editing) requestAnimationFrame(() => field.current?.focus())
            }}>
            {editing ? '收起编辑' : '编辑候选'}
          </button>
        </div>
        {(!editing || diff || rich) && <p>
          {draft ? <ReadingText text={draft} diff={diff} side="insert" source={source}/> : <small>候选为空</small>}
        </p>}
        <label hidden={!editing}>
          <textarea ref={field} aria-label="候选稿" rows={3} value={draft} disabled={busy} maxLength={20000}
            onChange={e => change(e.target.value)}/>
        </label>
      </div>
    </section>
  )
}
