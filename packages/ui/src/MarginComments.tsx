import { useLayoutEffect, useRef } from 'react'
import type { AuthorNote } from '../../core/src/browser'
import { editingNote, type NoteDraft } from './noteDraft'
import { Check, Delete, PencilLine, PenLine, X } from './symbols'

export function MarginComments({
  notes,
  activeLine,
  draft,
  onEdit,
  onChange,
  onCancel,
  onSave,
  onDeleteNote,
  onJumpLine,
}: {
  notes: AuthorNote[]
  activeLine: number
  draft?: NoteDraft
  onEdit(note: AuthorNote): void
  onChange(text: string): void
  onCancel(): void
  onSave(): void
  onDeleteNote(note: AuthorNote): void
  onJumpLine(line: number): void
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  const current = editingNote(notes, draft)
  const original = draft?.original
  const open = !!draft
  useLayoutEffect(() => {
    const input = field.current
    if (!input) return
    const column = input.closest('.margin-column')
    if (column) column.scrollTop = 0
    input.focus({ preventScroll: true })
  }, [open, original])

  if (!draft && notes.length === 0) return null
  const stale = draft?.stale || (original && !current)
  const saveable = !!draft?.text.trim() && !stale

  return (
    <section className="margin-comments" role="region" aria-label="页边作者批注">
      <header className="margin-comments-head">
        <strong>
          <PenLine />
          页边批注
        </strong>
        <small>{notes.length} 条</small>
      </header>

      {draft && (
        <form
          className="comment-card is-composer"
          onSubmit={(e) => {
            e.preventDefault()
            if (saveable) onSave()
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Escape') {
              e.stopPropagation()
              onCancel()
            } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault()
              if (saveable) onSave()
            }
          }}
        >
          <div className="comment-meta">
            <b>¶{String(draft.line + 1).padStart(2, '0')}</b>
            <span>{original ? '修改批注' : '新建批注'}</span>
            <button type="button" title="取消 (Esc)" onClick={onCancel}>
              <X />
            </button>
          </div>
          {draft.excerpt && <blockquote className="comment-quote">{draft.excerpt}</blockquote>}
          {stale && <p role="status">原文位置有变，请先复制批注，再重新定位。</p>}
          <textarea
            ref={field}
            aria-label={original ? '修改批注内容' : '批注内容'}
            rows={3}
            placeholder="记录修改备忘、伏笔构思或待考证线索（导出净稿时自动剥离，Ctrl+Enter 保存）…"
            value={draft.text}
            onChange={(e) => onChange(e.target.value)}
          />
          <div className="actions">
            <button type="button" onClick={onCancel}>取消</button>
            <button type="submit" className="primary" disabled={!saveable}>
              <Check />
              {original ? '保存' : '保存批注'}
            </button>
          </div>
        </form>
      )}

      <div className="margin-comments-list">
        {notes.map((note) => note !== current && (
          <div key={note.id} className={'comment-card' + (note.line === activeLine ? ' is-active' : '')}>
            <div className="comment-meta">
              <button
                type="button"
                className="comment-para-link"
                title="定位到批注所在段落"
                onClick={() => onJumpLine(note.line)}
              >
                ¶{String(note.line + 1).padStart(2, '0')}
              </button>
              <span className="comment-tag">作者批注</span>
              <div className="comment-ops">
                <button type="button" title="编辑批注" onClick={() => onEdit(note)}>
                  <PencilLine />
                </button>
                <button
                  type="button"
                  title="标记已解决并移除批注标签（可撤销）"
                  onClick={() => onDeleteNote(note)}
                >
                  <Delete />
                </button>
              </div>
            </div>
            <p className="comment-body" onDoubleClick={() => onEdit(note)}>
              {note.text}
            </p>
          </div>
        ))}
      </div>
    </section>
  )
}
