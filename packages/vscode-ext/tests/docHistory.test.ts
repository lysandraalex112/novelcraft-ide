import { expect, test } from 'bun:test'
import {
  applyDocHistoryChange,
  ClosedChapterHistory,
  createDocHistoryState,
  docHistoryFlags,
  reconcileDocHistoryNoOp,
} from '../src/docHistory'

test('同线重开续接撤销历史，文档版本重置、换线和外部改写互不干扰', () => {
  const recent = new ClosedChapterHistory()
  const state = createDocHistoryState({ text: '原稿', isDirty: false, version: 1 })
  applyDocHistoryChange(state, { text: '修订', version: 2, reason: 'edit' })
  recent.remember('甲', '修订', state)
  expect(recent.take('乙', '修订', 1)).toBeUndefined()
  const reopened = recent.take('甲', '修订', 1)!
  expect(docHistoryFlags(reopened)).toEqual({canUndo: true, canRedo: false})
  expect(applyDocHistoryChange(reopened, {text: '原稿', version: 2, reason: 'undo'})).toBe(true)
  expect(docHistoryFlags(reopened)).toEqual({canUndo: false, canRedo: true})
  recent.remember('甲', '原稿', reopened)
  expect(recent.take('甲', '外部修改', 1)).toBeUndefined()
})

test('文档历史追踪器：干净打开置灰，合并撤销回初稿立即清零，多步撤销与重做准确', () => {
  const state = createDocHistoryState({ text: '初稿', isDirty: false, version: 1 })
  expect(docHistoryFlags(state)).toEqual({ canUndo: false, canRedo: false })

  // 连续编辑两次
  expect(applyDocHistoryChange(state, { version: 2, text: '初稿A', reason: 'edit' })).toBe(true)
  expect(applyDocHistoryChange(state, { version: 3, text: '初稿AB', reason: 'edit' })).toBe(true)
  expect(docHistoryFlags(state)).toEqual({ canUndo: true, canRedo: false })

  // 同 version 幂等（多分栏不重复计数）
  expect(applyDocHistoryChange(state, { version: 3, text: '初稿AB', reason: 'edit' })).toBe(false)
  expect(state.undoDepth).toBe(2)

  // VS Code 合并撤销点一次回到打开时干净原稿
  expect(applyDocHistoryChange(state, { version: 4, text: '初稿', reason: 'undo' })).toBe(true)
  expect(docHistoryFlags(state)).toEqual({ canUndo: false, canRedo: true })

  // 重做后再编辑应清空 redoDepth
  expect(applyDocHistoryChange(state, { version: 5, text: '初稿AB', reason: 'redo' })).toBe(true)
  expect(docHistoryFlags(state)).toEqual({ canUndo: true, canRedo: false })
  expect(applyDocHistoryChange(state, { version: 6, text: '初稿ABC', reason: 'edit' })).toBe(true)
  expect(applyDocHistoryChange(state, { version: 7, text: '初稿AB', reason: 'undo' })).toBe(true)
  expect(docHistoryFlags(state)).toEqual({ canUndo: true, canRedo: true })
  expect(applyDocHistoryChange(state, { version: 8, text: '初稿新分支', reason: 'edit' })).toBe(true)
  expect(docHistoryFlags(state)).toEqual({ canUndo: true, canRedo: false })

  // 空栈执行无版本变化时兜底归零
  reconcileDocHistoryNoOp(state, 'undo')
  expect(docHistoryFlags(state)).toEqual({ canUndo: false, canRedo: false })
})

test('脏文档打开时允许撤销，新编辑回到初稿文字后再撤销不误清零', () => {
  const dirty = createDocHistoryState({ text: '未保存稿', isDirty: true, version: 1 })
  expect(docHistoryFlags(dirty)).toEqual({ canUndo: true, canRedo: false })

  const clean = createDocHistoryState({ text: '原稿', isDirty: false, version: 1 })
  applyDocHistoryChange(clean, { version: 2, text: '原稿1', reason: 'edit' })
  applyDocHistoryChange(clean, { version: 3, text: '原稿', reason: 'edit' })
  applyDocHistoryChange(clean, { version: 4, text: '原稿2', reason: 'edit' })
  expect(clean.returnedToOpenByEdit).toBe(true)
  applyDocHistoryChange(clean, { version: 5, text: '原稿', reason: 'undo' })
  expect(docHistoryFlags(clean)).toEqual({ canUndo: true, canRedo: true })
  applyDocHistoryChange(clean, { version: 6, text: '原稿1', reason: 'undo' })
  expect(docHistoryFlags(clean)).toEqual({ canUndo: true, canRedo: true })
  applyDocHistoryChange(clean, { version: 7, text: '原稿', reason: 'undo' })
  expect(docHistoryFlags(clean)).toEqual({ canUndo: false, canRedo: true })
})
