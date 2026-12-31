import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { chapterFromText, diffWordTokens, resolveChapterTimeline, type Entry } from '../../core/src/browser'
import { ConfirmAcceptAll, EditChange, Review, type ActiveReview } from '../src/Panels'
import { ResearchReview } from '../src/ResearchReview'

const original = '峰值载荷为 5 kN [@sample]。'
const proposed = '加固使峰值载荷显著提高至 5 kN [@sample]。'
const source = 'chapters/负荷试验.md'
const chapter = chapterFromText(original, 'target', '\n', source)
const sample: Entry = {
  name: '试件载荷', id: 'sample', kind: '实验数据', category: 'data',
  detail: '仅测量一组，未设对照。<!-- @note: 私下商议 -->', summary: '', origin: '载荷记录',
  sourcePath: 'sources/载荷.md',
  dataBindings: [{ file: 'results/试验.json', key: 'peak', liveValue: 5, unit: 'kN' }],
}
function unexpected() { throw Error('核对本身不应写入正文或打开其他视图') }
const bridge = { chapters: () => [chapter], rawBranch: 'main', entries: [sample], openDefinition: unexpected }
const item: ActiveReview = {
  id: 'demo', line: 0, start: 0, pos: 1, end: original.length + 1, baselineMode: false,
  from: original, to: proposed, why: '核对试验结果', tokens: diffWordTokens(original, proposed),
}
const passage = { source, text: original, line: 0, start: 0, title: '结果' }

test('常规审稿、手改与批量确认在数值未改时也能展示短语、原因和可回看的原始资料', () => {
  const common = { chapter, bridge }
  const html = [
    renderToStaticMarkup(<Review {...common} item={item} step={1} total={1} accept={unexpected} reject={unexpected} move={unexpected} edit={unexpected}/>),
    renderToStaticMarkup(<EditChange {...common} item={item} apply={unexpected} cancel={unexpected}/>),
    renderToStaticMarkup(<ConfirmAcceptAll {...common} items={[item]} baselineMode={false} confirm={unexpected} cancel={unexpected}/>),
    renderToStaticMarkup(<ResearchReview bridge={bridge} passage={passage} draft={proposed}/>),
  ]
  for (const result of html) {
    expect(result).toContain('新增 3 处')
    expect(result).toContain('<mark>显著</mark>')
    expect(result).toContain('回看依据')
    expect(result).toContain('仅测量一组，未设对照。')
    expect(result).toContain('打开资料')
    expect(result).not.toContain('私下商议')
  }
})

test('可编辑基线只提示残留或新增的问题，改回观测描述立即撤回，不显示过期快照', () => {
  const ch = { ...chapter, paragraphs: [proposed] }
  const change = { ...item, from: proposed, baselineMode: true }
  const draft = (text: string) => renderToStaticMarkup(
    <ResearchReview chapter={ch} bridge={bridge} items={[change]} draft={text}/>)
  expect(draft(proposed.replace('5', '12'))).toContain('新增 1 处 · 原有 3 处')
  expect(draft(original)).toBe('')
  expect(renderToStaticMarkup(<ResearchReview chapter={chapter} bridge={bridge} items={[change]}/>)).toBe('')
})

test('跨章对读只拿目标时点和剧情线的资料，其他章节即使同名也不能借用', () => {
  const other = { ...chapter, id: 'later', sourcePath: 'chapters/下一节.md' }
  const book = {
    ...bridge, chapters: () => [other], chapterTimes: resolveChapterTimeline([chapter, other]).list,
    entries: [{ ...sample, availableFromChapter: 'later', detail: '下一节才可见' },
      { ...sample, branch: 'private', detail: '其他剧情线' }, { ...sample, availableFromChapter: 'target' }],
  }
  const view = renderToStaticMarkup(<ResearchReview bridge={book} passage={passage} draft={proposed}/>)
  expect(view).toContain('仅测量一组')
  expect(view).not.toContain('下一节才可见')
  expect(view).not.toContain('其他剧情线')
  expect(renderToStaticMarkup(<ResearchReview bridge={book} passage={passage} draft={'<!-- @note: ' + proposed + ' -->'}/>)).toBe('')
})

test('不把资料原文当成网页或指令执行，缺少资料时保留局部回查', () => {
  const local = { ...bridge, entries: [{ ...sample, detail: '<script>示例</script>。无对照。' }] }
  const view = renderToStaticMarkup(<ResearchReview bridge={local} passage={passage} draft={proposed}/>)
  expect(view).not.toContain('<script>')
  expect(view).toContain('&lt;script&gt;')
  const unavailable = renderToStaticMarkup(<ResearchReview bridge={{ ...bridge, entries: [] }} passage={passage} draft={proposed}/>)
  expect(unavailable).toContain('仍需核对 · 出处')
  expect(unavailable).not.toContain('打开资料')
})
