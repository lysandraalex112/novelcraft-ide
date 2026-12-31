import { expect, test } from 'bun:test'
import { assembleContextPack, resolveEntityAtPoint } from '../../core/src/browser'
import { createBrowserBridge } from '../src/bridge/hostBridge'

test('0.7.0 浏览器模拟宿主：倒叙章识别、跨支线物品隔离与实时时间线告警', () => {
  const bridge = createBrowserBridge('novel')
  const chapters = bridge.chapters()
  expect(chapters.length).toBeGreaterThanOrEqual(4)

  const ch1 = chapters[0]
  const ch3 = chapters[2]
  const ch4Flashback = chapters[3]
  const lin = bridge.entries[0]

  // 1. 大纲应自动标出第4章为倒叙/插叙（storyTime: -30 < 3）
  const outline = bridge.buildOutline!()
  expect(outline.rows[3].storyTime).toBe(-30)
  expect(outline.rows[3].isFlashback).toBe(true)

  // 2. 第1章（storyTime: 1, main）悬停林风：屏蔽第3章秘密与物品
  const snapCh1 = resolveEntityAtPoint({
    entry: lin,
    chapter: ch1,
    allChapters: chapters,
    currentBranch: bridge.currentBranch,
    foreshadowingItems: bridge.foreshadowingItems,
  })
  expect(snapCh1.currentState['境界']).toBe('筑基初期')
  expect(snapCh1.knowledge).toHaveLength(0)
  expect(snapCh1.items).toHaveLength(0)
  expect(snapCh1.hiddenFutureCount).toBe(2)

  // 3. 第4章（倒叙 storyTime: -30）只能看到炼气大圆满，看不到第1章/第3章内容
  const snapFb = resolveEntityAtPoint({
    entry: lin,
    chapter: ch4Flashback,
    allChapters: chapters,
    currentBranch: bridge.currentBranch,
  })
  expect(snapFb.isFlashback).toBe(true)
  expect(snapFb.currentState['境界']).toBe('炼气大圆满')
  expect(snapFb.items).toHaveLength(0)

  // 4. 第3章切换主线 vs 黑化支线，物品与改稿上下文完全隔离
  const snapCh3Main = resolveEntityAtPoint({
    entry: lin,
    chapter: ch3,
    allChapters: chapters,
    currentBranch: bridge.currentBranch,
  })
  expect(snapCh3Main.items.map((i) => i.keyword)).toEqual(['青莲剑穗'])

  bridge.switchBranch!('story/heihua')
  expect(bridge.currentBranch).toContain('黑化线')
  const snapCh3Heihua = resolveEntityAtPoint({
    entry: lin,
    chapter: ch3,
    allChapters: chapters,
    currentBranch: bridge.currentBranch,
  })
  expect(snapCh3Heihua.items.map((i) => i.keyword)).toEqual(['赤煞残刃'])

  const heihuaPack = assembleContextPack({
    chapter: ch3,
    allChapters: chapters,
    entries: bridge.entries,
    currentBranch: bridge.currentBranch,
  })
  expect(heihuaPack.markdown).toContain('赤煞残刃')
  expect(heihuaPack.markdown).not.toContain('青莲剑穗')

  // 5. 在第1章误写「旧派剑首」触发角色提前知情告警
  const diags = bridge.diagnostics!({
    ...ch1,
    paragraphs: [...ch1.paragraphs, '林风心里暗念旧派剑首之名。'],
  })
  expect(diags.some((d) => d.kind === 'timeline' && d.title.includes('角色提前知情'))).toBe(true)

  // 6. 大纲修改故事时间并无损保存
  const updated = bridge.updateOutlineChapter!({
    sourcePath: outline.rows[3].sourcePath,
    storyTime: -60,
    storyTimeLabel: '两月前 · 寒崖',
  })
  expect(updated.ok).toBe(true)
  expect(bridge.buildOutline!().rows[3].storyTime).toBe(-60)
})
