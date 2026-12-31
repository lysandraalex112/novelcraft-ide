import { expect, test } from 'bun:test'
import { chapterFromText, parseForeshadowingLedger } from '../../core/src/browser'
import type { HostEvent, ViewEvent } from '../../shared/protocol'
import { createBrowserBridge } from '../src/bridge/hostBridge'
import { connect, type Session } from '../src/bridge/ide'

function withMockIde(surface: 'chapter' | 'ledger' | 'outline', run: (ctx: {
  sent: ViewEvent[]
  send(event: HostEvent): void
  getSession(): Session
}) => Promise<void> | void) {
  const events = new EventTarget()
  const sent: ViewEvent[] = []
  const original = ['window', 'document', 'acquireVsCodeApi'].map((key) => ({
    key,
    descriptor: Object.getOwnPropertyDescriptor(globalThis, key),
  }))

  let session!: Session
  try {
    Object.defineProperty(globalThis, 'window', {
      value: Object.assign(events, { setTimeout, clearTimeout }),
      configurable: true,
    })
    Object.defineProperty(globalThis, 'document', {
      value: {
        getElementById: (id: string) => (id === 'root' ? { dataset: { surface } } : null),
        querySelector: () => null,
      },
      configurable: true,
    })
    Object.defineProperty(globalThis, 'acquireVsCodeApi', {
      value: () => ({ postMessage: (msg: ViewEvent) => sent.push(msg) }),
      configurable: true,
    })

    connect((next) => {
      session = next
    })
    const send = (data: HostEvent) => events.dispatchEvent(new MessageEvent('message', { data }))
    return Promise.resolve(run({ sent, send, getSession: () => session })).finally(() => {
      for (const { key, descriptor } of original) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    })
  } catch (err) {
    for (const { key, descriptor } of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    throw err
  }
}

test('0.6.1 伏笔台账表面桥接：串行化更新、确认回执与复杂 YAML 冲突提示', async () => {
  await withMockIde('ledger', ({ sent, send, getSession }) => {
    expect(sent[0]).toEqual({ type: 'ready' })
    const doc = parseForeshadowingLedger(
      '# 注释\nitems:\n  - id: fs-001\n    title: 残缺玉简\n    status: open\n',
      'plots/foreshadowing.yaml',
    )
    send({
      type: 'ledgerDocument',
      state: {
        version: 1,
        document: doc,
        chapters: [
          {
            id: 'ch-001',
            title: '断桥',
            beat: '',
            wordCount: 120,
            sourcePath: 'chapters/ch-001.md',
            volume: '第一卷',
          },
        ],
      },
    })
    const session = getSession()
    expect(session.surface).toBe('ledger')
    expect(session.ledgerBridge).toBeDefined()

    session.ledgerBridge!.saveItems([{ ...doc.items[0], status: 'resolved' }])
    session.ledgerBridge!.saveFile!()
    expect(sent.filter((m) => m.type === 'ledgerUpdate')).toHaveLength(1)
    expect(sent.filter((m) => m.type === 'save')).toHaveLength(0)

    send({ type: 'ledgerAck', version: 2, document: doc })
    expect(sent.filter((m) => m.type === 'save')).toHaveLength(1)

    send({ type: 'ledgerConflict', notice: '当前伏笔台账格式复杂，请切换到源码修改。' })
    expect(getSession().ledgerBridge?.conflict).toContain('源码')
  })
})

test('0.6.1 全书大纲表面桥接：回写章节元数据与打开伏笔台账', async () => {
  await withMockIde('outline', ({ sent, send, getSession }) => {
    expect(sent[0]).toEqual({ type: 'ready' })
    send({
      type: 'outlineState',
      state: {
        bookTitle: '青云问道',
        entriesCount: 3,
        rows: [
          {
            id: 'ch-001',
            title: '断桥听雪',
            beat: '雪夜初遇',
            pov: '林风',
            status: 'drafting',
            wordCount: 420,
            sourcePath: 'chapters/vol-01/ch-001.md',
            volume: '第1卷',
            characters: ['林风'],
            plantedThreads: ['残缺玉简'],
            expectedThreads: [],
            overdueThreads: [],
          },
        ],
      },
    })
    const session = getSession()
    expect(session.surface).toBe('outline')
    session.outlineBridge!.updateChapter({
      sourcePath: 'chapters/vol-01/ch-001.md',
      title: '断桥听雪（新）',
      status: 'revising',
    })
    expect(sent.at(-1)).toEqual({
      type: 'outlineUpdateChapter',
      sourcePath: 'chapters/vol-01/ch-001.md',
      title: '断桥听雪（新）',
      status: 'revising',
    })

    session.outlineBridge!.openLedger!()
    expect(sent.at(-1)).toEqual({ type: 'openLedger' })
  })
})

test('0.6.1 章节表面桥接：原生助手独立工单、活动心跳与手工降级回执', async () => {
  await withMockIde('chapter', async ({ sent, send, getSession }) => {
    send({
      type: 'document',
      state: {
        version: 1,
        chapter: chapterFromText('---\nid: ch-001\ntitle: 断桥\n---\n林风站在桥头。', 'ch-001', '\n', 'chapters/ch-001.md'),
        entries: [],
        example: false,
      },
    })

    const before = sent.length
    expect(getSession().bridge.revealAgent!()).toBe(true)
    expect(sent.slice(before)).toEqual([{ type: 'revealAgent' }])

    const promise = getSession().bridge.handoffAssistant!({
      markdown: '# 工单正文',
      selectionText: '林风站在桥头',
      line: 0,
      fromOffset: 0,
      toOffset: 6,
      openSidebar: true,
      copy: true,
    })
    const msg = sent.find((m) => m.type === 'handoffAssistant')
    expect(msg).toBeDefined()
    send({
      type: 'handoffResult',
      requestId: 1,
      ok: true,
      saved: true,
      taskId: 'task-2026-01',
      taskPath: '.novel/tasks/records/task-2026-01/task.md',
      command: '请仅按 .novel/tasks/records/task-2026-01/task.md 执行本次改稿',
      sidebarOpened: false,
    })
    const res = await promise
    expect(res.ok).toBe(true)
    expect(res.sidebarOpened).toBe(false)
    expect(res.taskPath).toContain('task-2026-01')

    send({
      type: 'agentActivity',
      activity: { status: 'thinking', message: '正在核对设定', updatedAt: Date.now() },
    })
    expect(getSession().bridge.agentActivity?.status).toBe('thinking')
  })
})

test('0.6.1 浏览器模拟宿主：伏笔台账无损保存、大纲回写与独立编号工单', async () => {
  const bridge = createBrowserBridge('novel')

  const loaded = bridge.loadLedgerDocument!()
  expect(loaded.document.hasComments).toBe(true)
  expect(loaded.document.unknownItemKeys).toContain('priority')

  const saved = bridge.saveLedgerItems!([
    { ...loaded.document.items[0], status: 'resolved' },
    ...loaded.document.items.slice(1),
  ])
  expect(saved.ok).toBe(true)
  if (saved.ok) {
    expect(saved.raw).toContain('# 伏笔台账')
    expect(saved.raw).toContain('priority: high # 自定义未知字段')
    expect(saved.raw).toContain('status: resolved')
  }

  const reg = bridge.registerForeshadowing!({
    title: '山门铁锁',
    keyword: '铁锁',
    description: '铁锁上有旧剑痕',
    plantedChapter: 'ch-001',
    expectedResolveChapter: 'ch-003',
  })
  expect(reg.ok).toBe(true)
  expect(bridge.loadLedgerDocument!().document.items.some((i) => i.title === '山门铁锁')).toBe(true)

  const outline = bridge.buildOutline!()
  expect(outline.rows.length).toBeGreaterThanOrEqual(2)
  const firstRow = outline.rows[0]
  const up = bridge.updateOutlineChapter!({
    sourcePath: firstRow.sourcePath,
    title: '断桥听雪（改）',
    beat: '新节拍',
    status: 'revising',
  })
  expect(up.ok).toBe(true)
  expect(bridge.buildOutline!().rows[0].title).toBe('断桥听雪（改）')

  // 连续两次生成工单必须产生彼此独立的路径
  const r1 = await bridge.handoffAssistant!({
    markdown: '# 工单 1',
    selectionText: '测试选段 1',
    line: 0,
    fromOffset: 0,
    toOffset: 4,
    openSidebar: true,
    copy: false,
  })
  const r2 = await bridge.handoffAssistant!({
    markdown: '# 工单 2',
    selectionText: '测试选段 2',
    line: 0,
    fromOffset: 0,
    toOffset: 4,
    openSidebar: false,
    copy: false,
  })
  expect(r1.ok).toBe(true)
  expect(r2.ok).toBe(true)
  expect(r1.taskPath).not.toBe(r2.taskPath)
})
