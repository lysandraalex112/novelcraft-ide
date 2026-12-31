import { expect, test } from 'bun:test'
import { chapterFromText, entryFromText, parseEntityDocument } from '../../core/src/browser'
import type { HostEvent, ViewEvent } from '../../shared/protocol'
import { createBrowserBridge } from '../src/bridge/hostBridge'
import { connect, type Session } from '../src/bridge/ide'

test('0.6.0 宿主桥接：引用反查、带原选区定义跳转、跨章选区跳转与返回原选区', async () => {
  const events = new EventTarget()
  const sent: ViewEvent[] = []
  const original = ['window', 'acquireVsCodeApi'].map((key) => ({
    key,
    descriptor: Object.getOwnPropertyDescriptor(globalThis, key),
  }))

  try {
    Object.defineProperty(globalThis, 'window', {
      value: Object.assign(events, { setTimeout }),
      configurable: true,
    })
    Object.defineProperty(globalThis, 'acquireVsCodeApi', {
      value: () => ({ postMessage: (msg: ViewEvent) => sent.push(msg) }),
      configurable: true,
    })

    let session!: Session
    connect((next) => {
      session = next
    })
    const send = (data: HostEvent) => events.dispatchEvent(new MessageEvent('message', { data }))

    const lin = entryFromText(
      '---\nid: char-lin\nname: 林风\ntype: character\n---\n主角。',
      '林风',
      'entities/characters/林风.md',
    )
    send({
      type: 'document',
      state: {
        version: 1,
        chapter: chapterFromText('---\nid: ch-001\ntitle: 断桥听雪\n---\n林风站在桥头。', 'ch-001', '\n', 'chapters/ch-001.md'),
        entries: [lin],
        example: false,
      },
    })

    // 1. 增量引用反查请求与回执匹配
    const refPromise = session.bridge.queryReferences!(0)
    const refReq = sent.find((m) => m.type === 'queryReferences')
    expect(refReq).toEqual({
      type: 'queryReferences',
      requestId: 1,
      entryIndex: 0,
      entryKey: 'path:entities/characters/林风.md',
    })
    send({
      type: 'references',
      requestId: 1,
      report: {
        entryIndex: 0,
        entryKey: 'path:entities/characters/林风.md',
        entryName: '林风',
        totalHits: 1,
        chapterCount: 1,
        groups: [],
        logicChain: {
          entryIndex: 0,
          upstream: [],
          downstream: [],
          conflicts: [],
          cooccurrences: [],
          mentions: [],
          hasCycle: false,
        },
      },
    })
    expect((await refPromise).totalHits).toBe(1)

    // 2. 定义跳转携带 sourcePath 与原选区
    session.bridge.openDefinition!(0, { line: 0, fromOffset: 0, toOffset: 2, scrollTop: 120 })
    expect(sent.at(-1)).toEqual({
      type: 'definition',
      index: 0,
      name: '林风',
      sourcePath: 'entities/characters/林风.md',
      origin: { line: 0, fromOffset: 0, toOffset: 2, scrollTop: 120 },
    })

    // 3. 接收带原选区的跨章跳转与返回原选区命令
    send({
      type: 'jump',
      line: 3,
      fromOffset: 4,
      toOffset: 6,
      returnOrigin: {
        sourcePath: 'chapters/ch-001.md',
        chapterId: 'ch-001',
        chapterTitle: '断桥听雪',
        line: 0,
        fromOffset: 0,
        toOffset: 2,
      },
    })
    expect(session.jump).toEqual({ chapterId: 'ch-001', line: 3, fromOffset: 4, toOffset: 6 })
    expect(session.bridge.returnOrigin?.chapterTitle).toBe('断桥听雪')

    session.bridge.navigateBack!()
    expect(sent.at(-1)).toEqual({ type: 'navigateBack' })
  } finally {
    for (const { key, descriptor } of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})

test('0.6.0 设定卡表面桥接：串行化更新、确认回执与冲突告警', () => {
  const events = new EventTarget()
  const sent: ViewEvent[] = []
  const original = ['window', 'document', 'acquireVsCodeApi'].map((key) => ({
    key,
    descriptor: Object.getOwnPropertyDescriptor(globalThis, key),
  }))

  try {
    Object.defineProperty(globalThis, 'window', {
      value: Object.assign(events, { setTimeout }),
      configurable: true,
    })
    Object.defineProperty(globalThis, 'document', {
      value: {
        getElementById: (id: string) => (id === 'root' ? { dataset: { surface: 'entity' } } : null),
        querySelector: () => null,
      },
      configurable: true,
    })
    Object.defineProperty(globalThis, 'acquireVsCodeApi', {
      value: () => ({ postMessage: (msg: ViewEvent) => sent.push(msg) }),
      configurable: true,
    })

    let session!: Session
    connect((next) => {
      session = next
    })
    expect(sent[0]).toEqual({ type: 'ready' })

    const raw = '---\nid: char-lin\nname: 林风\ntype: character\n---\n剑修。\n'
    const doc = parseEntityDocument(raw, '林风', 'entities/characters/林风.md')
    const emptyReport = {
      entryIndex: 0,
      entryKey: 'path:entities/characters/林风.md',
      entryName: '林风',
      totalHits: 0,
      chapterCount: 0,
      groups: [],
      logicChain: {
        entryIndex: 0,
        upstream: [],
        downstream: [],
        conflicts: [],
        cooccurrences: [],
        mentions: [],
        hasCycle: false,
      },
    }

    const send = (data: HostEvent) => events.dispatchEvent(new MessageEvent('message', { data }))
    send({
      type: 'entityDocument',
      state: {
        version: 1,
        document: doc,
        entries: [doc.entry],
        report: emptyReport,
      },
    })
    expect(session.surface).toBe('entity')
    expect(session.entityBridge).toBeDefined()

    // 发送草稿后紧接 save，save 必须等待 entityAck 后再发送
    session.entityBridge!.saveDraft({ ...doc.draft, summary: '新提要' })
    session.entityBridge!.saveFile!()
    expect(sent.filter((m) => m.type === 'entityUpdate')).toHaveLength(1)
    expect(sent.filter((m) => m.type === 'save')).toHaveLength(0)

    send({ type: 'entityAck', version: 2, document: doc, report: emptyReport })
    expect(sent.filter((m) => m.type === 'save')).toHaveLength(1)

    // 复杂页首冲突不丢状态且暴露提示
    send({ type: 'entityConflict', notice: '当前页首格式复杂，请切换到源码修改。' })
    expect(session.entityBridge!.conflict).toContain('源码')
  } finally {
    for (const { key, descriptor } of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})

test('0.6.0 浏览器模拟宿主：增量全书引用反查与设定卡无损保存保留注释与未知字段', async () => {
  const bridge = createBrowserBridge('novel')
  const report = await bridge.queryReferences!(0)
  expect(report.entryName).toBe('林风')
  expect(report.chapterCount).toBeGreaterThanOrEqual(2)
  expect(report.totalHits).toBeGreaterThanOrEqual(4)
  expect(report.groups[0].volume).toBe('第1卷 青云初起')

  const loaded = bridge.loadEntityDocument!(0)!
  expect(loaded.document.hasComments).toBe(true)
  expect(loaded.document.unknownKeys).toContain('role')

  const saved = bridge.saveEntityDraft!(0, {
    ...loaded.document.draft,
    summary: '外门断桥剑修',
    aliases: [...loaded.document.draft.aliases, '青钢少年'],
  })
  expect(saved.ok).toBe(true)
  if (saved.ok) {
    expect(saved.raw).toContain('# 唯一编号')
    expect(saved.raw).toContain('role: "示例扩展字段"  # 未知字段保存时应原样保留')
    expect(saved.raw).toContain('青钢少年')
  }
})
