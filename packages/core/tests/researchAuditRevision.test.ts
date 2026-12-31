import { describe, expect, test } from 'bun:test'
import { chapterFromText } from '../src/codec'
import { lintChapter } from '../src/lint'
import { reviewResearchEdits, type ResearchEdit } from '../src/researchRevision'
import { inspectChapterSilently } from '../src/silentInspect'
import type { Entry } from '../src/types'

const record: Entry = {
  id: 'load', name: '负荷测定', aliases: ['载荷记录'], kind: '实验数据', category: 'data',
  sourcePath: 'sources/负荷测定.md', origin: '表三', summary: '样本试验',
  detail: '只测量 Q 组试件，未设对照，也未做显著性检验。',
  dataBindings: [{ key: 'force', liveValue: 75, unit: 'N', file: 'results/load.json' }],
}
const base = '🔎 Q 组负荷为 75 N [@load]。'
const proposed = '🔎 加固使 Q 组负荷显著提高至 75 N [@load]。'
const chapter = (body: string) => chapterFromText(body, 'chapter', '\n', 'chapters/一.md')
const edit = (current: string, original: string, proposed: string, line = 0, start = 0): ResearchEdit =>
  ({ line, start, current, original, proposed })

describe('普通修订、可编辑审稿与整批候选共用原段', () => {
  test('只改句子中的一小段也能回看原出处，重新编辑时区分已有疑点和新增推断', () => {
    const ch = chapter(base)
    const before = JSON.stringify(ch)
    const phrase = '显著提高至'
    const check = reviewResearchEdits(ch, [edit('为', '为', phrase, 0, base.indexOf('为'))], [record])!
    expect(check.map(i => [i.state, i.quote])).toEqual([['new', '显著'], ['new', '提高']])
    expect(check[0].evidence[0].sourcePath).toBe(record.sourcePath)
    const mixed = reviewResearchEdits(chapter(proposed), [edit(proposed, proposed, proposed.replace('75', '73'))], [record])!
    expect(mixed.map(i => [i.state, i.quote])).toEqual([
      ['remaining', '使'], ['remaining', '显著'], ['remaining', '提高'], ['new', '73'],
    ])
    expect(reviewResearchEdits(chapter(proposed), [edit(proposed, base, base)], [record])).toEqual([])
    expect(JSON.stringify(ch)).toBe(before)
  })

  test('审稿正文已是候选时仍按改前版本核对，多处改动按原始下标组装', () => {
    const ch = chapter(proposed)
    const result = reviewResearchEdits(ch, [edit(proposed, base, proposed)], [record])!
    expect(result.every(i => i.state === 'new')).toBe(true)
    const multi = reviewResearchEdits(chapter(base), [
      edit('75', '75', '81', 0, base.indexOf('75')), edit('为', '为', '提高至', 0, base.indexOf('为')),
    ], [record])!
    expect(multi.map(i => i.quote)).toEqual(['提高', '81'])
    const after = base.replace('为', '提高至').replace('75', '81')
    expect(multi.every(i => after.slice(i.start, i.end) === i.quote)).toBe(true)
    const unrelated = chapter(proposed + base)
    expect(reviewResearchEdits(unrelated, [edit(base, base, '观察到' + base, 0, proposed.length)], [record])).toEqual([])
  })

  test('过期、越界、重叠和私注范围一律不返回来源', () => {
    const ch = chapter(base)
    const one = edit(base, base, proposed)
    for (const changes of [
      [edit('手改', base, proposed)], [{ ...one, start: -1 }], [one, one], [edit(base, base, '<!-- @note: ' + proposed)],
    ]) expect(reviewResearchEdits(ch, changes, [record])).toBeUndefined()
    const masked = chapter('<!-- @note: 私注\n\n' + base + '\n\n结束 -->')
    expect(reviewResearchEdits(masked, [{ ...one, line: 1 }], [record])).toBeUndefined()
  })

  test('同一疑点多出现一次只新增一次，候选中的新编号和原别名重新解析', () => {
    const old = 'Q 组负荷显著提高 [@载荷记录]。'
    const changed = old + old
    const result = reviewResearchEdits(chapter(old), [edit(old, old, changed)], [record])!
    expect(result.map(i => i.state)).toEqual(['remaining', 'remaining', 'new', 'new'])
    const bad = reviewResearchEdits(chapter(old), [edit(old, old, old.replace('载荷记录', '遗失'))], [record])!
    expect(bad.map(i => [i.kind, i.state])).toEqual([['source', 'new']])
  })
})

describe('数据巡检只定位，不创建科研改稿候选', () => {
  const inspect = (before: string[], after: string[], entries: Entry[] = [record]) => {
    const target = chapter(after.join('\n\n'))
    return inspectChapterSilently(before, after, {
      checks: ['dataDrift'], diagnostics: lintChapter(target, entries),
      research: { chapter: target, entries, currentBranch: 'main' },
    })
  }
  test('仅在现有数据巡检授权下工作，不重复原数值诊断，不跨段提示', () => {
    expect(inspectChapterSilently([], [proposed], { checks: ['timeline'], research: { chapter: chapter(proposed), entries: [record] } })).toEqual([])
    expect(inspectChapterSilently([], [proposed], { checks: ['dataDrift'] })).toEqual([])
    const drift = proposed.replace('75', '86')
    const r = inspect([base, proposed], [drift, proposed])
    expect(r.map(i => i.selectionText).sort()).toEqual(['86 N', '使', '显著', '提高'].sort())
    expect(r.every(i => !i.replacement && !i.note.includes('sources/') && i.line === 0)).toBe(true)
    expect(inspect([drift], ['本次' + drift])).toEqual([])
    expect(inspect([drift], [drift])).toEqual([])
    expect(inspect([], [proposed]).map(i => i.selectionText)).toEqual(['使', '显著', '提高'])
  })
  test('更新引用条件后可以撤回，失联绑定只提示回查，静默模式不回传原典或批注', () => {
    const missing = { ...record, dataBindings: [{ ...record.dataBindings![0], liveValue: undefined, value: 75 }] }
    const lost = inspect([], [base], [missing])
    expect(lost).toHaveLength(1)
    expect(lost[0].note).toContain('实盘')
    expect(inspect([proposed], [base])).toEqual([])
    expect(inspect([], ['<!-- @note: 隐藏', proposed, '结束 -->'])).toEqual([])
    expect(inspect([], ['\x60\x60\x60\n' + proposed + '\n\x60\x60\x60'])).toEqual([])
    const stale = chapter(proposed)
    expect(inspectChapterSilently([], [base], { checks: ['dataDrift'], research: { chapter: stale, entries: [record] } })).toEqual([])
  })
  test('旧诊断同名或越界时不带出资料标题、数值和建议替换', () => {
    const other = { ...record, branch: 'different',
      dataBindings: [{ ...record.dataBindings![0], label: '其他线的字段', liveValue: 999 }] }
    const lost = inspect([], [base], [other])
    expect(lost).toHaveLength(1)
    expect(lost[0].selectionText).toBe('[@load]')
    expect(JSON.stringify(lost)).not.toMatch(/其他线|999/)
    expect(inspect([], [base], [other, record])).toEqual([])
    const repeated = { ...record, dataBindings: [{ ...record.dataBindings![0], liveValue: 999 }] }
    const ambiguous = inspect([], [base], [repeated, record])
    expect(ambiguous.map(i => i.selectionText)).toEqual(['[@load]'])
    expect(JSON.stringify(ambiguous)).not.toContain('999')
  })
})
