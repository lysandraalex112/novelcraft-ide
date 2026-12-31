import { expect, test } from 'bun:test'
import {
  applyMergeChoices, planRecovery, applyHunkDecisions, chapterFromText, computeProseDiff, pendingReviewItems,
  renameChapterHeader, recoveryDraftPath, type HunkDecision,
} from '../src'

test('只写变动字段，空提要不吞下一行，多行提要不遗留旧内容', () => {
  for (const nl of ['\n','\r\n']) {
    for (const goal of ['goal:', 'goal: |-' + nl + '  旧段落', 'goal: >' + nl + '  原提要']) {
      const text = ['---','title: "断桥 # 初雪" # 原注',goal,'status: 草稿','---',''].join(nl)
      const ch = chapterFromText(text,'001')
      expect(renameChapterHeader(ch,ch.title,'提要').header).toBe(text.replace(goal,'goal: "提要"'))
    }
  }
})

test('保留 beat 原键、标题和提要引号内的井号', () => {
  const text = '---\ntitle: 断桥\nbeat: "雪 # 夜" # 保留\n---\n'
  const ch = chapterFromText(text,'001')
  expect(renameChapterHeader(ch,ch.title,'更新').header).toBe(text.replace('雪 # 夜','更新'))
  expect(renameChapterHeader(ch,'新名',ch.beat).header).toBe(text.replace('断桥','"新名"'))
})

test('不同卷、分支的同名章节分别保存恢复稿', () => {
  const file = (vol:string,branch:string) => recoveryDraftPath('书稿','001',{sourcePath:'chapters/'+vol+'/001.md',branch})
  expect(file('卷一','main')).not.toBe(file('卷二','main'))
  expect(file('卷一','main')).not.toBe(file('卷一','story/test'))
})

test('遇到锚点或重复键时拒绝覆盖原稿', () => {
  for (const field of ['goal: &ref 原值\ncopy: *ref', 'goal: 甲\ngoal: 乙']) {
    const ch = chapterFromText('---\ntitle: 初雪\n' + field + '\n---\n正文', '001')
    expect(() => renameChapterHeader(ch, ch.title, '新值')).toThrow('源码')
  }
})

test('乱序审稿只展示未处理的新增段，标识与当前位置始终匹配', () => {
  const base = ['雪落断桥。', '天亮了。']
  const lines = [base[0], '新增甲。', '新增乙。', '新增丙。', base[1]]
  const diff = computeProseDiff('001', base, lines)
  const initial = pendingReviewItems(diff, {}, lines)
  expect(initial).toHaveLength(3)
  for (const order of [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]) {
    for (let mask = 0; mask < 8; mask++) {
      const decisions: Record<string, HunkDecision> = {}
      for (const i of order) {
        decisions[initial[i].id] = { status: mask & (1 << i) ? 'accepted' : 'rejected' }
        const current = applyHunkDecisions(diff, decisions)
        const pending = pendingReviewItems(diff, decisions, current)
        expect(pending.map(item => current[item.line])).toEqual(
          initial.filter(item => !decisions[item.id]).map(item => item.to),
        )
      }
    }
  }
})

test('恢复冲突保留独立的磁盘正文和新标题，双方修改提要时需要确认', () => {
  const baseText = '---\ntitle: 断桥\ngoal: 初遇\n---\n桥头。\n\n屋外下雨。'
  const current = chapterFromText(baseText.replace('断桥', '风雪').replace('桥头。', '桥头外部。')
    .replace('下雨', '下雪'), '001')
  const draft = {
    chapterId: '001', baseText, draftText: baseText.replace('桥头。', '桥头草稿。'),
    savedAt: '', paragraphs: ['桥头草稿。', '屋外下雨。'], title: '断桥', beat: '初遇', eol: '\n' as const,
  }
  const plan = planRecovery(draft, current)
  expect(plan.needsChoice).toBe(true)
  expect(plan.metaMerge.title).toBe('风雪')
  expect(applyMergeChoices(plan.merge, {}, 'local')).toEqual(['桥头草稿。', '屋外下雪。'])
  const metaOnly = planRecovery({ ...draft, paragraphs: current.paragraphs, beat: '相识' }, { ...current, beat: '别离' })
  expect(metaOnly.merge.conflicts).toHaveLength(0)
  expect(metaOnly.needsChoice).toBe(true)
})
