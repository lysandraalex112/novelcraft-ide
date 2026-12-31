import { beforeEach, describe, expect, test } from 'bun:test'
import { prepareTaskReview } from '../../core/src/browser'
import { createBrowserBridge } from '../src/bridge/hostBridge'

const storage = new Map<string, string>()

beforeEach(() => {
  storage.clear()
  ;(globalThis as unknown as { localStorage: Storage }).localStorage = {
    get length() {
      return storage.size
    },
    clear: () => storage.clear(),
    getItem: (k: string) => storage.get(k) ?? null,
    key: (i: number) => [...storage.keys()][i] ?? null,
    removeItem: (k: string) => {
      storage.delete(k)
    },
    setItem: (k: string, v: string) => {
      storage.set(k, v)
    },
  }
  ;(globalThis as unknown as { navigator: { clipboard: { writeText(t: string): Promise<void> } } }).navigator = {
    clipboard: {
      async writeText() {},
    },
  }
})

describe('0.8.0 UI HostBridge 预览全流程（多任务队列、安全改名撤销、实验数据台）', () => {
  test('浏览器预览多任务队列支持乱序回执三方合并与同段冲突拦截', async () => {
    const bridge = createBrowserBridge('novel')
    const ch = bridge.chapters()[0]

    const res1 = await bridge.handoffAssistant!({
      markdown: '# 工单 1',
      selectionText: ch.paragraphs[0],
      line: 0,
      fromOffset: 0,
      toOffset: ch.paragraphs[0].length,
      openSidebar: false,
      copy: false,
      chapterId: ch.id,
      chapterTitle: ch.title,
      sourcePath: ch.sourcePath,
      baseParagraphs: ch.paragraphs,
      instruction: '润色首段',
    })
    const res2 = await bridge.handoffAssistant!({
      markdown: '# 工单 2',
      selectionText: ch.paragraphs[2],
      line: 2,
      fromOffset: 0,
      toOffset: ch.paragraphs[2].length,
      openSidebar: false,
      copy: false,
      chapterId: ch.id,
      chapterTitle: ch.title,
      sourcePath: ch.sourcePath,
      baseParagraphs: ch.paragraphs,
      instruction: '润色第三段',
    })
    expect(bridge.tasks?.length).toBe(2)

    // 作者编辑首段
    const authorEdited = [...ch.paragraphs]
    authorEdited[0] = '作者手动改写的新首段。'
    bridge.save({ ...ch, paragraphs: authorEdited })

    // 工单 2 先回传 -> 无冲突合并保留作者首段！
    bridge.importTaskResult!(res2.taskId!, ch.paragraphs[2] + '（工单2润色）', '模拟回传')
    const task2 = bridge.tasks!.find((t) => t.id === res2.taskId)!
    const plan2 = prepareTaskReview(task2, bridge.chapters()[0].paragraphs)
    expect(plan2.canAutoApply).toBe(true)
    expect(plan2.mergedParagraphs![0]).toBe('作者手动改写的新首段。')
    expect(plan2.mergedParagraphs![2]).toContain('（工单2润色）')

    // 工单 1 后回传 -> 同段冲突拦截！
    bridge.importTaskResult!(res1.taskId!, '助手滞后改写的首段。', '模拟回传')
    const task1 = bridge.tasks!.find((t) => t.id === res1.taskId)!
    const plan1 = prepareTaskReview(task1, plan2.mergedParagraphs!)
    expect(plan1.canAutoApply).toBe(false)
    expect(plan1.merge.conflicts.length).toBe(1)

    // 刷新预览桥接后，独立任务记录持久化保留
    const reloadedBridge = createBrowserBridge('novel')
    expect(reloadedBridge.tasks?.length).toBe(2)
    expect(reloadedBridge.tasks?.find((t) => t.id === res1.taskId)?.status).toBe('pending_review')
  })

  test('浏览器预览全书安全改名仅改动勾选项并支持一键还原', async () => {
    const bridge = createBrowserBridge('novel')
    const origCh0 = bridge.chapters()[0].paragraphs.join('\n')
    const origName = bridge.entries[0].name

    const plan = await bridge.planRename!(0, '林云')
    expect(plan.definitionCount).toBe(1)
    expect(plan.primaryCount).toBeGreaterThan(0)

    // 故意取消勾选第 1 处正文命中
    const defaultIds = plan.occurrences.filter((o) => o.defaultSelected).map((o) => o.id)
    const firstChapterOcc = plan.occurrences.find((o) => o.fileKind === 'chapter' && o.defaultSelected)!
    const partialIds = defaultIds.filter((id) => id !== firstChapterOcc.id)

    const execRes = await bridge.executeRename!(0, '林云', partialIds)
    expect(execRes.ok).toBe(true)
    expect(execRes.canUndo).toBe(true)
    expect(bridge.entries[0].name).toBe('林云')
    // 被排除的命中处仍保持「林风」
    expect(bridge.chapters()[0].paragraphs[firstChapterOcc.line]).toContain('林风')

    // 一键撤销
    const undoRes = await bridge.undoRename!()
    expect(undoRes.ok).toBe(true)
    expect(undoRes.canUndo).toBe(false)
    expect(bridge.entries[0].name).toBe(origName)
    expect(bridge.chapters()[0].paragraphs.join('\n')).toBe(origCh0)
  })

  test('验收回归 #1/#2/#4（浏览器模拟宿主）：改名后新增正文撤销不被清除、偏移精准命中第二处、跨支线工单拒绝导入', async () => {
    const bridge = createBrowserBridge('novel')
    const ch0 = bridge.chapters()[0]
    const plan = await bridge.planRename!(0, '林云')
    await bridge.executeRename!(
      0,
      '林云',
      plan.occurrences.filter((o) => o.defaultSelected).map((o) => o.id),
    )

    // 改名后在首段前添加新句并在文末追加段落
    const renamedCh0 = bridge.chapters()[0]
    const editedParas = [
      '作者新增首句。' + renamedCh0.paragraphs[0],
      ...renamedCh0.paragraphs.slice(1),
      '作者新增尾声。',
    ]
    bridge.save({ ...renamedCh0, paragraphs: editedParas })

    // 撤销改名：林云还原为林风，且作者新增首句与尾声均保留！
    const undoRes = await bridge.undoRename!()
    expect(undoRes.ok).toBe(true)
    const restoredCh0 = bridge.chapters()[0]
    expect(restoredCh0.paragraphs[0].startsWith('作者新增首句。')).toBe(true)
    expect(restoredCh0.paragraphs[0]).toContain('林风')
    expect(restoredCh0.paragraphs[0]).not.toContain('林云')
    expect(restoredCh0.paragraphs[restoredCh0.paragraphs.length - 1]).toBe('作者新增尾声。')

    // #4 重复名字选第二处偏移精准导入
    const dupLine = '林风在桥上。林风在桥下。'
    const tDup = await bridge.handoffAssistant!({
      markdown: '# 工单',
      selectionText: '林风',
      line: 0,
      fromOffset: 6,
      toOffset: 8,
      openSidebar: false,
      copy: false,
      chapterId: restoredCh0.id,
      chapterTitle: restoredCh0.title,
      sourcePath: restoredCh0.sourcePath,
      baseParagraphs: [dupLine],
      instruction: '改第二处',
    })
    const impOk = bridge.importTaskResult!(tDup.taskId!, '林云')
    expect(impOk.ok).toBe(true)
    expect(bridge.tasks!.find((t) => t.id === tDup.taskId)?.resultParagraphs).toEqual(['林风在桥上。林云在桥下。'])

    // #2 切到黑化支线后拒绝导入主线工单
    bridge.switchBranch!('story/heihua')
    const crossBranchImp = bridge.importTaskResult!(tDup.taskId!, '支线误改')
    expect(crossBranchImp.ok).toBe(false)
  })

  test('学术预设实验数据工作台聚合实盘漂移并支持一键同步正文数值', () => {
    const bridge = createBrowserBridge('scholarly')
    const modelBefore = bridge.buildDataWorkbench!()
    expect(modelBefore.files.length).toBe(2)
    expect(modelBefore.totalDrifts).toBe(1)

    const driftedMetric = modelBefore.metrics.find((m) => m.driftCount > 0)!
    const usage = driftedMetric.usages.find((u) => u.drifted)!
    expect(usage.foundText).toBe('1.42 eV')
    expect(usage.replacement).toBe('1.38 eV')

    expect(usage.preview).toBeDefined()
    const preview = usage.preview!
    expect(bridge.syncDataUsage!({...preview, replacement: '99 eV'}).ok).toBe(false)
    expect(bridge.syncDataUsage!({...preview, basis: '另一条线'}).ok).toBe(false)
    const syncRes = bridge.syncDataUsage!(preview)
    expect(bridge.syncDataUsage!(preview).ok).toBe(false)
    expect(syncRes.ok).toBe(true)

    const modelAfter = bridge.buildDataWorkbench!()
    expect(modelAfter.totalDrifts).toBe(0)
    expect(bridge.chapters()[1].paragraphs[usage.line]).toContain('1.38 eV')
  })

  test('IDE 数据表面桥接 (data surface)：接收 dataWorkbenchState 并发送 syncDataUsage / openFile', async () => {
    const posted: unknown[] = []
    const listeners: Array<(ev: MessageEvent) => void> = []
    const origWindow = globalThis.window
    const origDoc = globalThis.document
    const origAcquire = (globalThis as Record<string, unknown>).acquireVsCodeApi

    try {
      ;(globalThis as unknown as { document: unknown }).document = {
        getElementById: () => ({ dataset: { surface: 'data' } }),
        querySelector: () => null,
      }
      ;(globalThis as unknown as { window: unknown }).window = {
        addEventListener: (type: string, fn: (ev: MessageEvent) => void) => {
          if (type === 'message') listeners.push(fn)
        },
        setTimeout,
        clearTimeout,
      }
      ;(globalThis as Record<string, unknown>).acquireVsCodeApi = () => ({
        postMessage: (m: unknown) => posted.push(m),
        getState: () => undefined,
        setState: () => {},
      })

      const { connect } = await import('../src/bridge/ide')
      let latestSession: import('../src/bridge/ide').Session | undefined
      connect((s) => {
        latestSession = s
      })
      expect(posted).toContainEqual({ type: 'ready' })

      const sampleModel = createBrowserBridge('scholarly').buildDataWorkbench!()
      for (const fn of listeners) {
        fn({
          data: {
            type: 'dataWorkbenchState',
            state: { model: sampleModel, filterFile: 'results/perovskite_300k.json' },
          },
        } as MessageEvent)
      }

      expect(latestSession?.surface).toBe('data')
      expect(latestSession?.dataBridge?.filterFile).toBe('results/perovskite_300k.json')
      latestSession?.dataBridge?.openFile?.('simulations/calc_dos.py')
      latestSession?.dataBridge?.syncUsage({
        sourcePath: 'chapters/ch-002.md',
        line: 1,
        start: 10,
        end: 17,
        paragraph: ' '.repeat(10) + '1.42 eV', basis: '来源',
        expectedText: '1.42 eV',
        replacement: '1.38 eV',
      })
      expect(posted).toContainEqual({ type: 'openFile', path: 'simulations/calc_dos.py' })
      expect(posted).toContainEqual({
        type: 'syncDataUsage',
        sourcePath: 'chapters/ch-002.md',
        line: 1,
        start: 10,
        end: 17,
        paragraph: ' '.repeat(10) + '1.42 eV', basis: '来源',
        expectedText: '1.42 eV',
        replacement: '1.38 eV',
      })
    } finally {
      ;(globalThis as unknown as { window: unknown }).window = origWindow
      ;(globalThis as unknown as { document: unknown }).document = origDoc
      if (origAcquire === undefined) delete (globalThis as Record<string, unknown>).acquireVsCodeApi
      else (globalThis as Record<string, unknown>).acquireVsCodeApi = origAcquire
    }
  })
})
