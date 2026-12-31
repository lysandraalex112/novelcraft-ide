import { describe, expect, test } from 'bun:test'
import { chapterFromText, entryFromText } from '../src/codec'
import { analyzeResearchClaims } from '../src/researchAudit'
import type { DataBinding, Entry } from '../src/types'

function experiment(detail: string, value = 42, unit = 'MPa'): Entry {
  return {
    id: 'bend', name: '弯曲试验', kind: '原典', category: 'source', origin: '表 2',
    sourcePath: 'sources/弯曲试验.md', detail, summary: '室温试验',
    dataBindings: [{ key: 'mean', file: 'results/bend.json', value: 42, unit, liveValue: value }],
  }
}

const single = experiment('室温下测量 S 组试件的弯曲强度。只记录了该组平均值，没有对照组，未作显著性检验。')
const chapter = (text: string) => chapterFromText(text, 'result')
function audit(text: string, entries: Entry[] = [single]) {
  const ch = chapter(text)
  const issues = analyzeResearchClaims(ch, entries)
  for (const issue of issues) {
    expect(ch.paragraphs[issue.line].slice(issue.start, issue.end)).toBe(issue.quote)
    expect(issue.quote.trim()).not.toBe('')
    expect(issue.reason).toMatch(/\p{Script=Han}/u)
  }
  return issues
}

describe('观测、组间比较、归因、显著性和外推分别核对', () => {
  const observation = '室温下，S 组的平均弯曲强度为 42 MPa [@bend]。'
  const effect = '涂层使 S 组的平均弯曲强度显著提高至 42 MPa [@bend]。'
  test('数值正确仍会提示额外的三项主张，定位保留原段 UTF-16 坐标', () => {
    expect(audit(observation)).toEqual([])
    const text = '引言。\r\n\r\n🔬 ' + observation + effect
    const issues = audit(text)
    expect(issues.map(i => [i.line, i.kind, i.quote])).toEqual([
      [1, 'causality', '使'], [1, 'significance', '显著'], [1, 'comparison', '提高'],
    ])
    expect(issues[0].evidence.some(e => e.entryIndex === 0 && e.sourcePath === single.sourcePath && e.quote.includes('没有对照组'))).toBe(true)
    expect(issues[1].evidence.some(e => e.quote.includes('未作显著性检验'))).toBe(true)
  })

  test('实盘改值只标旧数字，同步后撤回，不修改输入', () => {
    const source = experiment(single.detail)
    const original = JSON.stringify(source)
    expect(audit(observation, [source])).toEqual([])
    expect(JSON.stringify(source)).toBe(original)
    source.dataBindings![0].liveValue = 46
    const drift = audit(observation, [source])
    expect(drift).toHaveLength(1)
    expect(drift[0]).toMatchObject({ kind: 'measurement', quote: '42' })
    expect(drift[0].evidence).toContainEqual(expect.objectContaining({ sourcePath: 'results/bend.json', quote: '46' }))
    expect(audit(observation.replace('42', '46'), [source])).toEqual([])
  })

  test('原始摘录也能随版本变化重算，未标注的正文用组别、量纲和指标回查', () => {
    const source = { ...single, dataBindings: undefined, detail: '室温，S 组弯曲强度均值 42 MPa。仅有该组数据。' }
    const plain = observation.replace(' [@bend]', '')
    expect(audit(plain, [source])).toEqual([])
    expect(audit(effect.replace(' [@bend]', ''), [source]).map(i => i.kind)).toEqual(['causality', 'significance', 'comparison'])
    source.detail = source.detail.replace('42', '46')
    expect(audit(plain, [source]).map(i => i.quote)).toEqual(['42'])
    expect(audit(plain.replace('42', '46'), [source])).toEqual([])
  })

  test('补入同一研究的对照、检验及随机分配时逐项撤回，安全保留外推问题', () => {
    const source = experiment('室温下，涂层 S 组弯曲强度均值为 42 MPa，对照组为 36 MPa。')
    expect(audit(effect, [source]).map(i => i.kind)).toEqual(['causality', 'significance'])
    source.detail += '两组比较经 t 检验，预设 α=0.05，p = 0.012。'
    expect(audit(effect, [source]).map(i => i.kind)).toEqual(['causality'])
    source.detail += '采用随机分组，其余条件相同。'
    expect(audit(effect, [source])).toEqual([])
    const scope = audit(effect.replace(' [@bend]', '，适用于所有材料 [@bend]'), [source])
    expect(scope.map(i => i.kind)).toEqual(['scope'])
    source.detail = source.detail.replace('36', '58').replace('0.012', '0.62')
    const reversed = audit(effect, [source])
    expect(reversed.some(i => i.kind === 'comparison' && /相反|方向/.test(i.reason))).toBe(true)
    expect(reversed.some(i => i.kind === 'significance')).toBe(true)
  })

  test('不为问句、否定、尚待验证的推论、对话和检验名称报警，转折后的断言仍检查', () => {
    for (const text of [
      '涂层是否使强度显著提高 [@bend]？',
      '无法据此证明涂层使强度显著提高 [@bend]。',
      '尚未观察到弯曲强度显著提高 [@bend]。',
      'S 组无显著提高 [@bend]。',
      '提高样品热效率是我们的目标 [@bend]。',
      '实验组没有显著提高 [@bend]。',
      'S 组的提高不显著 [@bend]。',
      '尚无证据表明材料使强度显著提高 [@bend]。',
      '材料使强度显著提高，尚待验证 [@bend]。',
      '涂层使强度显著提高的说法有待验证 [@bend]。',
      '没有对照组，未作显著性检验 [@bend]。',
      '样本量不足，不能推广到所有材料 [@bend]。',
      '船夫叹道：“再提高些，怕是要 90 MPa。” [@bend]',
      '她提高了嗓门，使所有人都安静下来。她的心情显著好转。',
    ]) expect(audit(text)).toEqual([])
    expect(audit('未做显著性检验，但弯曲强度显著提高 [@bend]。').map(i => i.quote)).toEqual(['显著', '提高'])
  })

  test('只给一个当前结论使用同句的材料。相邻引文和同名另一项试验不能替代指定来源', () => {
    const other = { ...experiment('随机分组，涂层使 S 组弯曲强度高于对照组，预设 α=0.05，检验 p=0.01。'), id: 'other' }
    expect(audit('试验说明 [@other]。' + effect, [other, single]).map(i => i.kind))
      .toEqual(['causality', 'significance', 'comparison'])
    expect(audit(effect.replace('[@bend]', '[@bend] [@other]'), [other, single])).toEqual([])
    const counter = { ...other, id: 'counter', detail: 'S 组弯曲强度低于对照组，检验 p=0.68，差异不显著。' }
    const conflict = audit(effect.replace('[@bend]', '[@other] [@counter]'), [other, counter])
    expect(conflict.some(i => i.kind === 'comparison')).toBe(true)
    expect(conflict.some(i => i.kind === 'significance')).toBe(true)
    expect(new Set(conflict[0].evidence.map(e => e.entryIndex))).toEqual(new Set([0, 1]))
  })

  test('关联的补充实验能撤回对应提示，不替代明确引用的单组数据。加入相反结果后保留双方原句', () => {
    const extra: Entry = {
      ...experiment('随机分组，涂层使 S 组弯曲强度高于对照组，预设 α=0.05，p=0.01。', 53),
      id: 'trial', relations: [{ kind: 'supports', target: 'bend' }],
    }
    expect(audit(effect, [single, extra])).toEqual([])
    expect(audit(effect.replace('42', '53'), [single, extra]).map(i => i.kind)).toEqual(['measurement'])
    expect(audit(effect.replace('涂层', '加压'), [single, extra]).map(i => i.kind)).toEqual(['causality'])
    const contrary: Entry = {
      ...extra, id: 'response', detail: 'S 组弯曲强度没有显著提高，结果低于对照组。',
      relations: [{ kind: 'contradicts', target: 'bend' }],
    }
    const check = audit(effect, [single, extra, contrary])
    expect(check.some(i => i.kind === 'comparison')).toBe(true)
    expect(check.some(i => i.kind === 'significance')).toBe(true)
    expect(new Set(check[0].evidence.map(e => e.entryIndex))).toEqual(new Set([0, 1, 2]))
    expect(audit(effect, [single, { ...extra, branch: 'side' }]).map(i => i.kind)).toEqual(['causality', 'significance', 'comparison'])
  })

  test('显著性依据随原文阈值、实盘检验结果更新。正文新增的具体检验数值也要能回查', () => {
    const result = 'S 组平均弯曲强度为 42 MPa，差异显著 [@bend]。'
    const source = experiment('S 组平均弯曲强度。组间检验预设 α=0.001，p=0.01。')
    expect(audit(result, [source]).map(i => i.kind)).toEqual(['significance'])
    source.detail = 'S 组平均弯曲强度。组间检验预设 α=0.05。'
    source.dataBindings!.push({ file: 'results/bend.json', key: 'p_value', liveValue: 0.028 })
    expect(audit(result, [source])).toEqual([])
    expect(audit(result.replace('差异显著', 'p<0.05'), [source])).toEqual([])
    expect(audit(result.replace('差异显著', 'p<0.01'), [source])[0]).toMatchObject({ kind: 'significance', quote: 'p<0.01' })
    source.dataBindings![1].liveValue = 0.48
    expect(audit(result, [source]).map(i => i.kind)).toEqual(['significance'])
    source.dataBindings![1].liveValue = undefined
    expect(audit(result, [source]).map(i => i.kind)).toEqual(['significance'])
  })

  test('缺资料仅在明确的实验结论上提示，不凭数量要求给小说或叙事性文字加引文', () => {
    expect(audit('高温下，K 组样本实测硬度均值为 8 GPa。', [])[0]).toMatchObject({ kind: 'source', quote: '8 GPa' })
    expect(audit('涂层使强度显著提高至 42 MPa。').map(i => i.kind)).toEqual(['causality', 'significance', 'comparison'])
    expect(audit('这组人平均走了 4 公里。他说：“试验里测得 300 米。”', [])).toEqual([])
    expect(audit('他在地图上测得 42 米。', [])).toEqual([])
  })

  test('直接承接的推论可回看前一句，隔开的其他论断不能借用它的证据', () => {
    const follow = '这说明涂层使其显著提高。'
    expect(audit(observation + follow).map(i => i.quote)).toEqual(['使', '显著', '提高'])
    expect(audit(observation + '道路尽头有一座高山。' + follow)).toEqual([])
    expect(audit(observation.replace('。', '；') + follow).map(i => i.quote)).toEqual(['使', '显著', '提高'])
    expect(audit(observation + '这并不说明涂层使其显著提高。')).toEqual([])
  })

  test('相对变化量另核对基准值和分母，不当作绝对测量值的单位变更', () => {
    const source = experiment('S 组弯曲强度均值为 42 MPa，对照组为 35 MPa。')
    const claim = 'S 组平均弯曲强度比对照组提高了 20% [@bend]。'
    expect(audit(claim, [source])).toEqual([])
    expect(audit(claim.replace('20%', '21%'), [source])[0]).toMatchObject({ kind: 'comparison', quote: '21%' })
    expect(audit(claim).some(f => f.kind === 'unit')).toBe(false)
    expect(audit(claim, [{ ...source, detail: source.detail.replace('35', '0') }])[0].reason).toContain('分母')
  })
})

describe('引用与测量精度', () => {
  test('原有数值、单位、组别和条件是独立证据，绝不只比较数字子串', () => {
    for (const value of ['142', '-42', '0.42', '−42', '42.08', '4.2e-1']) {
      expect(audit('S 组弯曲强度为 ' + value + ' MPa [@bend]。')[0]).toMatchObject({ kind: 'measurement', quote: value })
    }
    expect(audit('S 组弯曲强度为 4.2e1 MPa [@bend]。')).toEqual([])
    for (const unit of ['kPa', 'mPa', 'MPa/s']) {
      expect(audit('S 组弯曲强度为 42 ' + unit + ' [@bend]。')[0]).toMatchObject({ kind: 'unit', quote: unit })
    }
    expect(audit('S 组弯曲强度为 42 [@bend]。')[0].kind).toBe('unit')
    expect(audit('高温下，T 组弯曲强度为 42 MPa [@bend]。').map(i => i.quote)).toEqual(['高温', 'T 组'])
    expect(audit('S 组弯曲强度中位数为 42 MPa [@bend]。')[0]).toMatchObject({ kind: 'condition', quote: '中位数' })
    expect(audit('S 组抗拉强度为 42 MPa [@bend]。')[0]).toMatchObject({ kind: 'condition', quote: '抗拉' })
    expect(audit('本研究的有效样本为42个 [@bend]。')).toEqual([])
  })

  test('低频量纲、容差、参考式链接、测量条件和统计值各自处理', () => {
    const band = experiment('300 K 退火态，实测带隙。', 1.38, 'eV')
    band.dataBindings![0].tolerance = 0.005
    expect(audit('在 300 K 退火条件下，带隙收敛至 1.382 eV [@bend]。', [band])).toEqual([])
    expect(audit('在 310 K 退火条件下，带隙为 1.38 eV [@bend]。', [band]).map(i => i.quote)).toEqual(['310 K'])
    expect(audit('带隙为 [1.42 eV][value]。\n\n[value]: results/bend.json#mean', [band])[0])
      .toMatchObject({ kind: 'measurement', quote: '1.42' })
    expect(audit('流速 3.1 m/s² [@bend]。', [experiment('加速度计记录。', 3.1, 'm/s²')])).toEqual([])
  })

  test('多字段必须明确定位，不拿任一同量纲的数值凑证据，缺失的依赖不能退回历史值', () => {
    const source = experiment(single.detail)
    const field: DataBinding = { key: 'peak', file: 'results/bend.json', liveValue: 48, unit: 'MPa' }
    source.dataBindings!.push(field)
    expect(audit('测试结果 48 MPa [@bend]。', [source])[0].kind).toBe('locator')
    expect(audit('测试结果 48 MPa [@bend:peak]。', [source])).toEqual([])
    expect(audit('测试结果 48 MPa [@bend:mean]。', [source])[0].kind).toBe('measurement')
    expect(audit('测试结果 48 MPa [@bend:other]。', [source])[0].kind).toBe('locator')
    source.dataBindings![0].liveValue = undefined
    expect(audit('均值 42 MPa [@bend:mean]。', [source])[0].reason).toContain('实盘')
    source.dataBindings![0].missingInputs = ['width']
    expect(audit('均值 42 MPa [@bend:mean]。', [source])[0].reason).toContain('计算')
  })

  test('数字正确而分组错误的同句不能借用另一组，实测数据改变后只重看相关位置', () => {
    const second = { ...experiment('T 组的弯曲强度均值。', 51), id: 'second' }
    const text = 'S 组均值为 42 MPa [@bend]，T 组均值为 51 MPa [@second]。'
    expect(audit(text, [single, second])).toEqual([])
    expect(audit(text.replace('51', '42'), [single, second]).map(i => i.start)).toEqual([text.indexOf('51')])
  })

  test('参考式链接改指另一文件会重核。链接别名与旧编号相同也不能回退，私注中的定义无效', () => {
    const recent = { ...experiment(single.detail, 63), id: 'recent', sourcePath: 'sources/recent.md' }
    recent.dataBindings![0].file = 'results/recent.json'
    const sentence = 'S 组均值为 [42 MPa][bend]。'
    const def = '[bend]: results/recent.json#mean'
    const result = audit(sentence + '\n\n' + def, [single, recent])
    expect(result.map(i => i.quote)).toEqual(['42'])
    expect(result[0].evidence.every(e => e.entryIndex === 1)).toBe(true)
    expect(audit(sentence + '\n\n' + def.replace('recent', 'removed'), [single, recent])[0].kind).toBe('source')
    expect(audit(sentence + '\n\n<!-- @note: 隐藏\n\n' + def + '\n\n-->', [single, recent])).toEqual([])
  })

  test('不展示无关字段和其他资料中的私注，失联实盘不回退到别名记录', () => {
    const source = experiment(single.detail)
    source.dataBindings![0].label = '平均值'
    source.dataBindings!.push({ key: 'noise', label: '另批试件', file: 'results/more.json', unit: 'K', liveValue: 170 })
    const selected = audit('试验值 43 MPa [@bend:平均值]。', [source])
    expect(selected[0].kind).toBe('measurement')
    expect(JSON.stringify(selected)).not.toMatch(/另批|170|more\.json/)
    const noLive = { ...source, dataBindings: [{ ...source.dataBindings![0], liveValue: '  ' }] }
    expect(audit('实测值 0 MPa [@bend]。', [noLive])[0].reason).toContain('实盘')
  })
})

describe('版本、定位、逐字摘录与可见范围', () => {
  const original = entryFromText([
    '---', 'id: record', 'name: 水路志', 'type: source', '---', '两版异文。',
    '## 甲版 · 卷一', '过津须持木牌。', '## 乙版 · 卷二', '过津须持铜牌。',
  ].join('\n'), '水路志', 'sources/水路志.md')
  test('仅所引版本中唯一出现的原句可撤回逐字疑点，别处相同不替代定位', () => {
    const text = '《水路志》载：“过津须持铜牌。” [@record#乙版:卷二]'
    expect(audit(text, [original])).toEqual([])
    const wrong = audit(text.replace('铜牌', '木牌'), [original])
    expect(wrong[0]).toMatchObject({ kind: 'quotation', quote: '过津须持木牌。' })
    expect(wrong[0].evidence[0].quote).toContain('铜牌')
    expect(audit(text.replace('卷二', '卷三'), [original])[0]).toMatchObject({ kind: 'locator', quote: '卷三' })
    expect(audit(text.replace('乙版', '丙版'), [original])[0]).toMatchObject({ kind: 'locator', quote: '丙版' })
    expect(audit(text.replace('#乙版:卷二', ''), [original])[0].kind).toBe('locator')
    const duplicate = structuredClone(original)
    duplicate.variants![1].text += '过津须持铜牌。'
    expect(audit(text, [duplicate])[0].kind).toBe('quotation')
    expect(audit('见 [@missing]。', [original])[0].kind).toBe('source')
  })

  test('只读卡片摘要不能当作原文，重复编号不能随意挑选', () => {
    const incomplete = { ...original, variants: undefined, detail: '', summary: '过津须持铜牌。' }
    expect(audit('原文为“过津须持铜牌。” [@record]', [incomplete])[0].reason).toContain('原文')
    expect(audit('见 [@record]。', [original, original])[0].reason).toContain('多')
    expect(audit('见 [@record]。', [{ ...original, status: '已撤回' }])[0].kind).toBe('source')
    expect(audit('见 [[水路志#乙版]]。', [original])).toEqual([])
    expect(audit('原文为“过津须持铜牌。” [乙版][book]\n\n[book]: sources/水路志.md#乙版', [original])).toEqual([])
    expect(audit('见 [乙版][book]\n\n[book]: sources/水路志.md#丙版', [original])[0].kind).toBe('locator')
    expect(audit('[无关][constructor]。', [original])).toEqual([])
  })

  test('分支和章节时点先于来源解析，传回最初的词条下标，不泄漏未获准的资料', () => {
    const target = chapter('S 组均值为 49 MPa [@bend]。')
    const other = { ...single, branch: 'side', detail: '另一条线不应带出' }
    const future = { ...single, availableFromChapter: 'next', detail: '下一章不应带出' }
    const opts = { currentBranch: 'main', allChapters: [target, { id: 'next', title: '后续' }] }
    const result = analyzeResearchClaims(target, [other, future, single], opts)
    expect(result[0].evidence.every(e => e.entryIndex === 2)).toBe(true)
    expect(JSON.stringify(result)).not.toContain('不应带出')
    const blank = analyzeResearchClaims(target, [other, future], opts)
    expect(blank[0]).toMatchObject({ kind: 'source', evidence: [] })
  })

  test('跳过跨段批注、代码、公式和未闭合的私注，证据不携带来源批注', () => {
    const text = [
      '<!-- @note: 42 kPa [@bend]', '涂层使强度显著提高 [@bend] -->',
      '~~~md\n99 MPa [@bend]\n~~~', '$$99 MPa [@bend]$$',
      '\x60显著提升 [@bend]\x60', '没有论断。<!-- @note: 56 MPa [@bend]',
    ].join('\n\n')
    expect(audit(text)).toEqual([])
    const note = experiment('<!-- @note: 隐藏的试验 -->' + single.detail)
    expect(JSON.stringify(audit('强度显著提高 [@bend]。', [note]))).not.toContain('隐藏的试验')
  })
})
