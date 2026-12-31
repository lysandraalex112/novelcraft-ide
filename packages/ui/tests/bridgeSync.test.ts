import { expect, test } from 'bun:test'
import { chapterFromText } from '../../core/src/browser'
import type { HostEvent, ViewEvent } from '../../shared/protocol'
import { connect, historyShortcut, type Session } from '../src/bridge/ide'

test('正文历史快捷键只接受撤销和重做，避开输入法切换及宿主调试快捷键', () => {
  const event = {ctrlKey:true,metaKey:false,shiftKey:false,altKey:false,key:'z'}
  expect(historyShortcut(event)).toBe('undo')
  expect(historyShortcut({...event,key:'Z',shiftKey:true})).toBe('redo')
  expect(historyShortcut({...event,key:'y'})).toBe('redo')
  expect(historyShortcut({...event,ctrlKey:false,metaKey:true})).toBe('undo')
  expect(historyShortcut({...event,altKey:true})).toBeUndefined()
  expect(historyShortcut({...event,ctrlKey:false})).toBeUndefined()
  expect(historyShortcut({...event,key:'y',shiftKey:true})).toBeUndefined()
})

test('撤销后不补发历史恢复稿，冲突取消的工单不再进入发送队列', async () => {
  const events = new EventTarget()
  const sent: ViewEvent[] = []
  const original = ['window', 'acquireVsCodeApi'].map(key => ({
    key, descriptor: Object.getOwnPropertyDescriptor(globalThis, key),
  }))
  try {
    Object.defineProperty(globalThis, 'window', { value: Object.assign(events, { setTimeout }), configurable: true })
    Object.defineProperty(globalThis, 'acquireVsCodeApi', {
      value: () => ({ postMessage: (msg: ViewEvent) => sent.push(msg) }), configurable: true,
    })
    let session!: Session
    connect(next => { session = next })
    const state = (version: number, text: string) => ({
      version, chapter: chapterFromText(text, '001'), entries: [], example: false,
    })
    const send = (data: HostEvent) => events.dispatchEvent(new MessageEvent('message', { data }))
    const edit = (text: string) => session.bridge.save({ ...session.bridge.chapters()[0], paragraphs: [text] })
    send({ type: 'document', state: state(1, '原稿。') })
    const commands: string[] = []
    const dispose = session.bridge.onChapterCommand!(command => commands.push(command))
    send({ type: 'chapterCommand', command: 'find' })
    dispose()
    send({ type: 'chapterCommand', command: 'snapshot' })
    expect(commands).toEqual(['find'])
    edit('修改。')
    session.bridge.history!('undo')
    expect(sent.some(msg => msg.type === 'undo')).toBe(false)
    send({ type: 'ack', version: 2 })
    expect(sent.filter(msg => msg.type === 'undo')).toHaveLength(1)
    send({ type: 'document', state: state(3, '原稿。') })
    await new Promise(resolve => setTimeout(resolve, 400))
    expect(sent.some(msg => msg.type === 'saveRecovery')).toBe(false)
    edit('本地新稿。')
    const task = session.bridge.submitTask!('模拟工单', true).then(() => true, () => false)
    send({ type: 'conflict', state: state(4, '外部新稿。') })
    expect(await task).toBe(false)
    session.bridge.resolveConflict!(['合并稿。'])
    send({ type: 'ack', version: 5 })
    expect(sent.some(msg => msg.type === 'task')).toBe(false)
    expect(sent.filter(msg => msg.type === 'saveRecovery')).toHaveLength(1)
    const newer = session.bridge.submitTask!('第二份', true)
    send({ type: 'taskResult', requestId: 1, ok: true, saved: true, taskPath: '旧路径' })
    send({ type: 'taskResult', requestId: 2, ok: true, saved: true, taskPath: '新路径' })
    expect((await newer).taskPath).toBe('新路径')

    edit('核对过的回执。')
    session.bridge.completeTask!('task-1', 'v1')
    const updates = () => sent.filter(msg => msg.type === 'update')
    const before = updates().length
    send({ type: 'conflict', state: state(5, '合并稿。') })
    expect(session.conflict).toBe(true)
    expect(updates()).toHaveLength(before)
    expect(sent.some(msg => msg.type === 'completeTask')).toBe(false)
    const retry = session.bridge.retryWrite!
    retry()
    retry()
    expect(updates()).toHaveLength(before + 1)
    expect(updates().at(-1)?.lines).toEqual(['核对过的回执。'])
    send({ type: 'ack', version: 6 })
    expect(sent.filter(msg => msg.type === 'completeTask')).toHaveLength(1)
    expect(session.bridge.retryWrite).toBeUndefined()

    edit('不能写到另一条线。')
    const count = updates().length
    send({ type: 'conflict', state: { ...state(7, '另一条线。'), rawBranch: 'other' } })
    expect(session.conflict).toBe(true)
    expect(session.bridge.retryWrite).toBeUndefined()
    expect(updates()).toHaveLength(count)
  } finally {
    for (const { key, descriptor } of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
