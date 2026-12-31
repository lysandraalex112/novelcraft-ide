import { describe, expect, test } from 'bun:test'
import { Schema } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { extractAuthorNotes } from '../../core/src/codec'
import { editingNote, mapNoteDraft, noteAtPosition, startNoteDraft } from '../src/noteDraft'

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { content: 'inline*' },
    text: { group: 'inline' },
    softBreak: { group: 'inline', inline: true },
  },
})
function documentOf(...lines: string[]) {
  const doc = schema.node('doc', null, lines.map(line => schema.node('paragraph', null,
    line.split('\n').flatMap((segment, i) => [
      ...(i ? [schema.node('softBreak')] : []),
      ...(segment ? [schema.text(segment)] : []),
    ]),
  )))
  return EditorState.create({ doc })
}

const tag = '<!-- @note: 核对潮时 -->'

describe('作者批注跟随正文位置', () => {
  test('同段重复、跨段重复和软换行都按实际点击位置区分', () => {
    const lines = ['江岸' + tag, '旧稿' + tag + '\n桥🌙' + tag]
    const state = documentOf(...lines)
    const notes = extractAuthorNotes(lines)
    const third = notes[2]
    const from = state.doc.child(0).nodeSize + 1 + third.start
    expect(noteAtPosition(state.doc, notes, from, from + tag.length, tag)).toBe(third)
    expect(noteAtPosition(state.doc, notes, from - 1, from + tag.length - 1, tag)).toBeUndefined()
    expect(noteAtPosition(state.doc, notes, from, from + tag.length, tag.replace('潮', '雪'))).toBeUndefined()
    const draft = { ...startNoteDraft(state.doc, from, from + tag.length, third), text: '第三条手改' }
    const tr = state.tr.insertText('新稿', from).split(2)
    const mapped = mapNoteDraft(draft, tr)
    const next = extractAuthorNotes(['江', '岸' + tag, lines[1].replace('🌙', '🌙新稿')])
    expect(editingNote(next, mapped)).toBe(next[2])
    expect(mapped.text).toBe('第三条手改')
  })

  test('删除或改动了正在编辑的那一条，只保留可复制的手改，绝不跳到重复项', () => {
    const line = '潮落' + tag + tag
    const state = documentOf(line)
    const notes = extractAuthorNotes([line])
    const draft = { ...startNoteDraft(state.doc, 3, 3 + tag.length, notes[0]), text: '还没有保存' }
    for (const tr of [state.tr.delete(3, 3 + tag.length), state.tr.insertText('早', 16)]) {
      const mapped = mapNoteDraft(draft, tr)
      expect(mapped.stale).toBe(true)
      expect(mapped.text).toBe('还没有保存')
      expect(editingNote(notes, mapped)).toBeUndefined()
    }
  })

  test('新批注跟随前文插段和删字，选中原句被改写时停止保存', () => {
    const state = documentOf('岸边。', '灯火不灭。')
    const draft = startNoteDraft(state.doc, 6, 10)
    expect(draft).toMatchObject({ line: 1, offset: 4, excerpt: '灯火不灭' })
    const updated = mapNoteDraft(draft, state.tr.delete(1, 2).split(2))
    expect(updated).toMatchObject({ line: 2, offset: 4 })
    expect(mapNoteDraft(draft, state.tr.insertText('光', 7, 8)).stale).toBe(true)
    expect(mapNoteDraft(draft, state.tr.insertText('他看见', 6))).toMatchObject({ line: 1, offset: 7 })
  })

  test('跨段批注锚在首段，光标批注留在追加文字之前', () => {
    const state = documentOf('舟上。', '夜色。')
    const draft = startNoteDraft(state.doc, 2, 7)
    expect(draft).toMatchObject({ line: 0, offset: 1, excerpt: '上。\n夜' })
    const cursor = startNoteDraft(state.doc, 4, 4)
    expect(mapNoteDraft(cursor, state.tr.insertText('又一夜。', 4))).toMatchObject({ line: 0, offset: 3 })
    expect(mapNoteDraft(cursor, state.tr.delete(0, 5)).stale).toBe(true)
  })
})
