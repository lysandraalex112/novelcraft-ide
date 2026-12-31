import { expect, test } from 'bun:test'
import { chapterFromText } from '../../core/src/browser'
import type { HostEvent, ViewEvent } from '../../shared/protocol'
import { buildChapterCommandGroups } from '../src/chapterCommands'
import { connect, type Session } from '../src/bridge/ide'
import { findProse } from '../src/find'
import { applyReplacements } from '../src/revisions'

test('更多操作菜单按使用频率分组，新建改稿任务紧邻本章任务并使用任务清单图标', () => {
  const groups = buildChapterCommandGroups({
    mode: 'write',
    native: true,
    reviewing: false,
    conflict: false,
    pendingTasks: 2,
    dismissedCount: 1,
    hasReturnOrigin: true,
    canRename: true,
    canUndoRename: true,
    canRegisterForeshadowing: true,
    hasParallelSources: true,
    canTakeSnapshot: true,
    canOpenOutline: true,
    canOpenLedger: true,
    canOpenDataWorkbench: true,
    canOpenBookshelf: true,
  })
  expect(groups.map((g) => g.title)).toEqual(['选段与改稿', '本章编辑', '词条与导航', '版本与导出', '全书工具'])
  expect(groups[0].items.map((it) => it.label)).toEqual([
    '新建改稿任务…',
    '本章改稿任务',
    '插入页边批注',
    '登记伏笔…',
  ])
  expect(groups[0].items[0].icon).toBe('checklist')
  expect(groups[0].items[1].shortcut).toBe('2 份待审')
  expect(groups[2].items[0].id).toBe('returnOrigin')
  expect(groups[4].items[0].icon).toBe('outline')
  expect(groups[1].items.some((it) => it.id === 'restoreDismissed')).toBe(true)
  expect(groups[2].items.some((it) => it.id === 'undoRename')).toBe(true)
})

test('审稿与对照模式不生成空分组，且条件项按状态显隐', () => {
  const reviewGroups = buildChapterCommandGroups({
    mode: 'review',
    native: false,
    reviewing: true,
    conflict: false,
    pendingTasks: 0,
    dismissedCount: 0,
    hasReturnOrigin: false,
    canRename: false,
    canUndoRename: false,
    canRegisterForeshadowing: false,
    hasParallelSources: false,
    canTakeSnapshot: false,
    canOpenOutline: false,
    canOpenLedger: false,
    canOpenDataWorkbench: false,
    canOpenBookshelf: false,
  })
  expect(reviewGroups.every((g) => g.items.length > 0)).toBe(true)
  expect(reviewGroups.map((g) => g.title)).toEqual(['选段与改稿', '本章编辑', '版本与导出'])
  expect(reviewGroups[1].items[0]).toMatchObject({ id: 'editMeta', disabled: true })

  const parallelGroups = buildChapterCommandGroups({
    mode: 'parallel',
    native: true,
    reviewing: false,
    conflict: false,
    pendingTasks: 0,
    dismissedCount: 0,
    hasReturnOrigin: false,
    canRename: false,
    canUndoRename: false,
    canRegisterForeshadowing: false,
    hasParallelSources: true,
    canTakeSnapshot: true,
    canOpenOutline: false,
    canOpenLedger: false,
    canOpenDataWorkbench: false,
    canOpenBookshelf: false,
  })
  expect(parallelGroups.map((g) => g.title)).toEqual(['本章编辑', '版本与导出'])
  expect(parallelGroups.flatMap((g) => g.items).some((it) => it.id === 'parallel')).toBe(false)
})

test('ide 桥接准确同步 canUndo / canRedo 与 historyState 事件', () => {
  const events = new EventTarget()
  const sent: ViewEvent[] = []
  const original = ['window', 'acquireVsCodeApi'].map((key) => ({
    key,
    descriptor: Object.getOwnPropertyDescriptor(globalThis, key),
  }))
  try {
    Object.defineProperty(globalThis, 'window', { value: Object.assign(events, { setTimeout }), configurable: true })
    Object.defineProperty(globalThis, 'acquireVsCodeApi', {
      value: () => ({ postMessage: (msg: ViewEvent) => sent.push(msg) }),
      configurable: true,
    })
    let session!: Session
    connect((next) => {
      session = next
    })
    const send = (data: HostEvent) => events.dispatchEvent(new MessageEvent('message', { data }))
    send({
      type: 'document',
      state: {
        version: 1,
        chapter: chapterFromText('初稿。', '001'),
        entries: [],
        example: false,
        canUndo: false,
        canRedo: false,
      },
    })
    expect(session.bridge.canUndo).toBe(false)
    expect(session.bridge.canRedo).toBe(false)

    session.bridge.save({ ...session.bridge.chapters()[0], paragraphs: ['改稿。'] })
    send({ type: 'ack', version: 2 })
    expect(session.bridge.canUndo).toBe(true)
    expect(session.bridge.canRedo).toBe(false)

    send({ type: 'historyState', canUndo: false, canRedo: true })
    expect(session.bridge.canUndo).toBe(false)
    expect(session.bridge.canRedo).toBe(true)

    session.bridge.save({ ...session.bridge.chapters()[0], paragraphs: ['再改。'] })
    send({ type: 'ack', version: 3, canUndo: true, canRedo: false })
    expect(session.bridge.canUndo).toBe(true)
    expect(session.bridge.canRedo).toBe(false)
  } finally {
    for (const { key, descriptor } of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})

test('同步查找快路径连续替换两处文本后偏移准确且不拆段', () => {
  let lines = ['林风推开门，林风看向院中积雪。']
  const first = findProse({ lines, query: '林风', exact: false, whole: false, regex: false })
  expect(first.hits).toHaveLength(2)
  const next1 = applyReplacements(lines, [{ ...first.hits[0], to: '苏晴' }])
  expect(next1).toEqual(['苏晴推开门，林风看向院中积雪。'])
  lines = next1!

  const second = findProse({ lines, query: '林风', exact: false, whole: false, regex: false })
  expect(second.hits).toHaveLength(1)
  const next2 = applyReplacements(lines, [{ ...second.hits[0], to: '苏晴' }])
  expect(next2).toEqual(['苏晴推开门，苏晴看向院中积雪。'])
  expect(next2).toHaveLength(1)
})
