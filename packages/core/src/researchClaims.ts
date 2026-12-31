import { segmentWords } from './diff'
import type { ResearchFinding } from './researchAudit'
import type { DataBinding } from './types'

export type ResearchSource = {
  label: string
  origin: string
  entryIndex: number
  sourcePath?: string
  text: string
  summary: string
  bindings: readonly DataBinding[]
  canQuote: boolean
  relation?: 'supports' | 'contradicts'
}

export type Report = (kind: ResearchFinding['kind'], start: number, text: string, reason: string, sources?: ResearchSource[]) => void
type Reading = { start: number; raw: string; number: string; value: number; unit: string }

const numeric = (raw: string) => Number(raw.replace(/−/g, '-'))
const unitKey = (s: string) => s.replace('µ', 'μ').replace('％', '%').replace('℃', '°C').replace(/\^2/g, '²').replace(/\^3/g, '³')
const temperature = /^(?:℃|°[CF]|K)$/
const sample = /(?<![A-Za-z0-9])(?:[A-Za-z]{1,6}\d*|[甲乙丙丁戊己庚辛壬癸]|实验|试验|处理|观察|干预|治疗|空白|对照|安慰剂)\s*组/g
const statistic = /中位数|中位值|平均值?|均值|最大值|最小值|峰值|标准差/g
const statisticKeys: Record<string, string> = { mean: '均值', avg: '均值', median: '中位数', max: '最大值', min: '最小值', peak: '峰值', sd: '标准差' }
const statKey = (s: string) => s.replace(/平均值?/, '均值').replace('中位值', '中位数')
const groupKey = (s: string) => s.replace(/\s/g, '')
const pKey = /^p(?:[_-]?value|值)?$/i
const alphaKey = /^(?:alpha|α|显著性水平)$/i
const live = (b: DataBinding) => b.missingInputs?.length || !String(b.liveValue ?? '').trim() ? NaN : numeric(String(b.liveValue))

function readings(text: string): Reading[] {
  const out: Reading[] = []
  // Consume the complete unit, including a denominator, rather than accepting the
  // prefix of e.g. a rate as a pressure. Bare numbers need an observation cue.
  const literal = /(?<![\w.])([+\-−]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+\-−]?\d+)?)(?:[ \t\u00a0\u3000]*(℃|°[CF]|[%％‰]|[A-Za-zμµΩ]+(?:[²³]|\^[23])?(?:[\/·][A-Za-zμµΩ]+(?:[²³]|\^[23])?)*|毫秒|分钟|小时|秒|千米|公里|厘米|毫米|米|千克|克|毫升|升))?/gu
  for (const m of text.matchAll(literal)) {
    const before = text.slice(Math.max(0, m.index - 16), m.index)
    if (/(?:[pPα]\s*[<>=≤≥]|表|图|第)\s*$/.test(before)) continue
    if (!m[2] && !/(?:为|达到|至|测得|数值|均值|中位数|结果|等于)\s*$/.test(before)) continue
    if (!m[2] && /^\s*[位例人个名组年月日张份篇次]/.test(text.slice(m.index + m[0].length))) continue
    const value = numeric(m[1])
    if (Number.isFinite(value)) out.push({ start: m.index, raw: m[0], number: m[1], value, unit: m[2] || '' })
  }
  return out
}

function negative(text: string, start: number, end: number) {
  const before = text.slice(Math.max(0, start - 48), start).split(/[。！？，,；;\n]|但是?|然而|不过|而是/).at(-1)!
  const tail = text.slice(end, end + 38)
  const after = tail.split(/[。！，,；;\n]|但是?|然而|不过|而是/)[0]
  return /未(?!处理组)|没有|不能|无法|并非|不是|并不|不曾|不足|不宜|难以|不可|不支持|不代表|不显著|无(?:证据|明显|显著|从|法)|[无不]$|缺乏|是否|能否|尚待|可能|假设|如果|旨在|为了/.test(before) ||
    /有待|尚待|仍需验证|尚无定论|尚不清楚|不成立|不显著|无法确定|是.{0,6}目标|[?？]/.test(after) ||
    /^[^，,。；;]*[，,]\s*(?:尚待|有待|尚需|仍需|尚无定论)/.test(tail)
}

function sameSample(text: string, source: string) {
  const present = (s: string) => [...s.matchAll(sample)].filter(m => !negative(s, m.index, m.index + m[0].length))
    .map(m => groupKey(m[0])).filter(g => g !== '对照组')
  const a = present(text)
  const b = present(source)
  return !a.length || !b.length || a.some(g => b.includes(g))
}

/** Narrow an unmarked observation by the measured property and units, never by the value alone. */
export function relatedMeasurements(text: string, candidates: ResearchSource[]) {
  const values = readings(text).filter(q => !!q.unit && !negative(text, q.start, q.start + q.raw.length))
  const units = values.map(q => unitKey(q.unit))
  const observation = /实验|均值|样本|显著|组(?:的)?(?:平均|中位数)/.test(text) ?
    values.find(v => !temperature.test(v.unit)) ?? values[0] : undefined
  if (!units.length || !candidates.length) return { matches: [], observation }
  const terms = segmentWords(text).filter(s => /^\p{Script=Han}{2,}$/u.test(s) &&
    !/^(?:研究|结果|均值|平均值?|测量|样本|室温|实验|试验|显著|提高|统计|检验|测得|表明)$/.test(s))
  const matches = candidates.filter(s => {
    const context = [s.label, s.text, ...s.bindings.map(b => b.label)].join(' ')
    return terms.some(t => context.includes(t)) && sameSample(text, context) &&
      (s.bindings.some(b => b.unit && units.includes(unitKey(b.unit))) || readings(s.text).some(q => units.includes(unitKey(q.unit))))
  })
  return { matches, observation }
}

function checkConditions(text: string, sources: ResearchSource[], report: Report) {
  const context = sources.map(s => [s.label, s.origin, s.text, ...s.bindings.map(b => b.label)].join(' ')).join('\n')
  const fieldStats = sources.flatMap(s => s.bindings.map(b => statisticKeys[b.key.toLowerCase()] ?? ''))
  // Shared units alone cannot identify the measured property. Flag an explicit
  // change of qualifier only when the head and both qualifiers are present.
  const metrics = (value: string) => [...value.matchAll(/(\p{Script=Han}{2})(强度|压力|浓度|密度|温度|速度|指数|效率|硬度|系数)/gu)]
    .filter(m => !/平均|测试|测得|实测|样品|[的组使为下]/.test(m[1]))
  const knownMetrics = metrics(context)
  for (const m of metrics(text)) {
    const peers = knownMetrics.filter(p => p[2] === m[2])
    if (peers.length && !peers.some(p => p[1] === m[1])) {
      report('condition', m.index, m[1], '所引记录测量的是「' + peers[0][0] + '」，请核对指标名称。')
    }
  }
  const dimensions = [
    { re: sample, key: groupKey, name: '组别' },
    { re: statistic, key: statKey, name: '统计量' },
    { re: /室温|常温|高温|低温|[+\-−]?\d+(?:\.\d+)?\s*(?:℃|°[CF]|K)(?![a-zA-Z])/g,
      key: (s: string) => unitKey(s.replace(/\s/g, '').replace('常温', '室温')), name: '温度' },
    { re: /表\s*\d+(?:[-.]\d+)?/g, key: groupKey, name: '表号' },
  ]
  for (const d of dimensions) {
    const known = [...context.matchAll(d.re)].filter(m => !negative(context, m.index, m.index + m[0].length)).map(m => d.key(m[0]))
    if (d.re === statistic) known.push(...fieldStats.filter(Boolean))
    if (!known.length) continue
    for (const m of text.matchAll(d.re)) {
      if (m[0] === '对照组' && /(?:比|于|与|较)\s*$/.test(text.slice(0, m.index))) continue
      if (!known.includes(d.key(m[0])) && !negative(text, m.index, m.index + m[0].length)) {
        report('condition', m.index, m[0], '当前记录的' + d.name + '为「' + [...new Set(known)].join('、') + '」，请核对这项测量所用的条件。')
      }
    }
  }
}

function fieldFor(text: string, q: Reading, bindings: readonly DataBinding[]) {
  if (bindings.length < 2) return bindings
  const labelled = bindings.filter(b => (b.label && text.includes(b.label)) ||
    [...text.matchAll(statistic)].some(m => statKey(m[0]) === statisticKeys[b.key.toLowerCase()]))
  if (labelled.length === 1) return labelled
  const compatible = bindings.filter(b => b.unit && unitKey(q.unit) === unitKey(b.unit))
  return compatible.length ? compatible : bindings
}

function fromText(source: ResearchSource, text: string, q: Reading) {
  const values = readings(source.text).filter(v => temperature.test(q.unit) === temperature.test(v.unit))
  const sameUnit = values.filter(v => unitKey(v.unit) === unitKey(q.unit))
  if (sameUnit.length < 2) return sameUnit.length ? sameUnit : values
  return sameUnit.filter(v => {
    const clause = source.text.slice(0, v.start).split(/[，,；;。\n]/).at(-1)!
    const group = clause.match(sample)?.at(-1)
    return !group || groupKey(text).includes(groupKey(group))
  })
}

function checkReadings(text: string, sources: ResearchSource[], report: Report) {
  const values = readings(text)
  for (const q of values) {
    if (negative(text, q.start, q.start + q.raw.length)) continue
    if (temperature.test(q.unit) && values.some(v => !temperature.test(v.unit))) continue
    if (unitKey(q.unit) === '%' && /(?:提高|增长|增加|减少|降低|下降|上升|提升)了?\s*$/.test(text.slice(0, q.start))) {
      const rates = sources.map(s => comparisonPair(s, text)).filter(p => p !== undefined)
      if (rates.length !== 1 || rates[0].base <= 0) {
        report('comparison', q.start, q.raw, '需要可定位的基准值及分母，才能复算这项相对变化。')
      } else {
        const { base, value } = rates[0]
        const actual = Math.abs(value - base) / base * 100
        const decimals = q.number.split('.')[1]?.length ?? 0
        if (Math.abs(q.value - actual) >= 0.5 * 10 ** -decimals) {
          report('comparison', q.start, q.raw, '按对照值 ' + base + ' 作分母，复算的变化幅度约为 ' + Number(actual.toPrecision(6)) + '%。')
        }
      }
      continue
    }
    const observations: Array<{ value: number; unit: string; tolerance: number }> = []
    const evidence: ResearchSource[] = []
    for (const s of sources) {
      const fields = fieldFor(text, q, s.bindings.filter(b => !pKey.test(b.key) && !alphaKey.test(b.key)))
      if (fields.length > 1) {
        report('locator', q.start, q.raw, '此处可对应多个数据字段，请在引文中指定本次所用的指标。', [s])
        continue
      }
      const b = fields[0]
      if (b) {
        const selected = { ...s, bindings: [b] }
        const value = live(b)
        if (!Number.isFinite(value)) {
          report('measurement', q.start, q.number, b.missingInputs?.length ?
            '计算依赖尚不完整，请回查原始输入。' : '还没有这个字段的实盘值，无法用旧记录核对。', [selected])
          continue
        }
        evidence.push(selected)
        observations.push({ value, unit: b.unit ?? '', tolerance: b.tolerance ?? 1e-6 })
      } else {
        evidence.push(s)
        for (const v of fromText(s, text, q)) observations.push({ value: v.value, unit: v.unit, tolerance: 1e-6 })
      }
    }
    if (!observations.length) {
      if (!sources.some(s => s.bindings.length)) report('measurement', q.start, q.raw, '所引摘录中缺少相应的测量记录，请回看数据行和条件。')
      continue
    }
    const unit = observations.find(o => unitKey(o.unit) !== unitKey(q.unit))
    if (unit) {
      report('unit', q.start + (q.unit ? q.raw.length - q.unit.length : 0), q.unit || q.number,
        unit.unit ? '当前记录使用「' + unit.unit + '」，请核对单位和换算。' : '当前数据字段没有标明单位，请回看表头。', evidence)
    } else if (observations.some(o => Math.abs(o.value - q.value) > o.tolerance)) {
      const expected = [...new Set(observations.map(o => [o.value, o.unit].join(' ').trim()))]
      report('measurement', q.start, q.number, expected.length > 1 ? '同一指标的记录不一致，请对照各组数据和版本。' :
        '当前记录为 ' + expected[0] + '，请回看正文是否仍沿用旧数值。', evidence)
    }
  }
}

const upwards = /提高|提升|升高|增加|增长|增强|上升|改善|高于|大于|优于|超过|更高|更强/g
const downwards = /降低|下降|减少|减小|减弱|低于|小于|更低/g
const causality = /(?<!即)使(?:得)?(?!用|者|命)|导致|造成|引起|归因于|促使|证明|证实|产生了?因果效应|有效(?=[，。\s；]|$)/g
const significance = /(?:统计学)?显著(?:性差异|性(?!检验|水平))?(?!性(?:检验|水平))|(?:具有|有)统计学意义/g
const scope = /(?:所有|任何|任意|每种|各类)(?:的)?(?=材料|条件|样本|群体|人群|患者|试件|温度|地区|实验|场景|类型|物种)|普遍适用|普遍有效|推广到|推广至|必然/g

function affirmative(text: string, re: RegExp) {
  return [...text.matchAll(re)].filter(m => !negative(text, m.index, m.index + m[0].length))
}

const pValue = /(?<![A-Za-z])[pP]\s*值?\s*(<=|>=|[<≤=>≥])\s*(0?\.\d+|[01](?![\d.]))/g
type TestResult = { op: string; value: number }

function implies(result: TestResult, claim: TestResult) {
  if (claim.op === '=') return result.op === '=' && result.value === claim.value
  const up = /^[>≥]/.test(claim.op)
  if (result.op !== '=' && up !== /^[>≥]/.test(result.op)) return false
  if (result.value === claim.value) return !/^[<>]$/.test(claim.op) || result.op === claim.op
  return up ? result.value > claim.value : result.value < claim.value
}

// A reported p alone is not a decision rule. Prefer the source's threshold and
// never silently assume an alpha for another experiment.
function testEvidence(source: ResearchSource) {
  const { text, bindings } = source
  const p = bindings.filter(b => pKey.test(b.key))
  const alpha = bindings.find(b => alphaKey.test(b.key))
  const limit = alpha ? live(alpha) : Number(/(?:α|显著性水平)\s*(?:=|为)?\s*(0?\.\d+)/.exec(text)?.[1])
  const results = p.length ? p.map(b => ({ op: '=', value: live(b) })) :
    affirmative(text, pValue).map(m => ({ op: m[1], value: Number(m[2]) }))
  const tests = results.filter(t => t.value >= 0 && t.value <= 1)
  const negativeResult = /不显著|未达(?:到)?(?:统计学)?显著|无统计学意义|(?:无|没有|未见)显著|检验未通过/.test(text)
  const positiveResult = /显著性检验通过|检验(?:结果)?(?:显示|表明)?[^，。]{0,10}差异显著/.test(text) && !negativeResult
  const hasLimit = limit > 0 && limit < 1
  const significant = hasLimit ? tests.some(t => implies(t, { op: '<', value: limit })) : positiveResult
  const contrary = negativeResult || (hasLimit && tests.some(t => implies(t, { op: '≥', value: limit })))
  return { tests, significant, contrary }
}

function comparisonPair(source: ResearchSource, text: string) {
  const rows = readings(source.text)
  const controls = rows.filter(q => /(?:对照组|基线|干预前|处理前)[^，,。；;\n]{0,20}$/.test(source.text.slice(0, q.start)))
  if (controls.length !== 1 || !sameSample(text, source.text)) return
  const base = controls[0]
  const fields = source.bindings.filter(b => b.unit && unitKey(b.unit) === unitKey(base.unit))
  const peers = rows.filter(q => q !== base && unitKey(q.unit) === unitKey(base.unit))
  const value = fields.length ? fields.length === 1 ? live(fields[0]) : NaN : peers.length === 1 ? peers[0].value : NaN
  if (Number.isFinite(value)) return { value, base: base.value }
}

function compareEvidence(source: ResearchSource, text: string) {
  const raw = source.text
  const directions = new Set<number>()
  const control = affirmative(raw, /对照组|对照试验|对照实验|基线|干预前|处理前/g)
  if (control.length) {
    if (affirmative(raw, upwards).length) directions.add(1)
    if (affirmative(raw, downwards).length) directions.add(-1)
    // Infer direction only for a distinct control value and one matching result.
    const pair = comparisonPair(source, text)
    if (pair) directions.add(Math.sign(pair.value - pair.base))
  }
  if (/两组(?:间)?(?:无|没有)差异|无组间差异|两组(?:结果)?相同/.test(raw)) directions.add(0)
  const design = affirmative(raw, /随机(?:化|分组|分配|对照)|仅改变|唯一变量|控制了?其他变量/g).length > 0 &&
    !/非随机|未随机|存在混杂|无法归因/.test(raw)
  return { source, directions, design, ...testEvidence(source) }
}

function causeOf(text: string, term: RegExpMatchArray) {
  if (term[0] === '归因于') return text.slice(term.index! + term[0].length).trim().match(/^[\p{Script=Han}]{2}/u)?.[0]
  return text.slice(0, term.index).trim().match(/(?:[\p{Script=Han}]{2}|[a-zA-Z][a-zA-Z0-9-]*)$/u)?.[0]
}

export function checkClaims(text: string, sources: ResearchSource[], report: Report, related: ResearchSource[] = []) {
  if (!sources.some(s => s.bindings.length || /测量|测得|均值|样本|试验|实验|检验|对照|统计/.test(s.text) ||
    readings(s.text).length) && !/实验|试验|测得|均值|样本|检验|统计/.test(text) &&
    !(text.match(sample) && readings(text).length)) return
  const up = affirmative(text, upwards)
  const down = affirmative(text, downwards)
  if (up.length || down.length || readings(text).some(q => !negative(text, q.start, q.start + q.raw.length))) {
    checkConditions(text, sources, report)
    checkReadings(text, sources, report)
  }
  const applicable = [...sources, ...related].filter(s => sameSample(text, s.text))
  const evidence = applicable.map(s => compareEvidence(s, text))
  const supporting = evidence.filter(e => e.source.relation !== 'contradicts')
  const review: Report = (kind, start, quote, reason) => report(kind, start, quote, reason, applicable.length ? applicable : sources)
  const conflict = (sign: number) => evidence.some(e => e.directions.has(-sign) || e.directions.has(0))
  const matches = (sign: number) => supporting.some(e => e.directions.has(sign)) && !conflict(sign)
  for (const { sign, terms } of [{ sign: 1, terms: up }, { sign: -1, terms: down }]) {
    if (matches(sign)) continue
    for (const term of terms) {
      review('comparison', term.index, term[0], conflict(sign) ?
        '有记录与这里的比较方向不同，请回看各组原始结果。' : '还没找到同一条件下可比较的对照或基线，请核对变化方向。')
    }
  }
  const causes = affirmative(text, causality)
  for (const m of causes) {
    if (/证明|证实/.test(m[0]) && (causes.length > 1 || !up.length && !down.length)) continue
    if (m[0] === '使' && !up.length && !down.length && !/有效|变化|改变|差异|失效/.test(text)) continue
    const factor = causeOf(text, m)
    const sign = up.length ? 1 : down.length ? -1 : 0
    const design = supporting.some(e => e.design && (!factor || e.source.text.includes(factor)) &&
      (sign ? e.directions.has(sign) : e.directions.size))
    if (!design || (sign && conflict(sign))) review('causality', m.index, m[0],
      '这处把结果归因于特定因素，请回查可比对照、干预方式和其他变量。')
  }
  for (const m of affirmative(text, pValue)) {
    const p = { op: m[1], value: Number(m[2]) }
    if (!supporting.some(e => e.tests.some(t => implies(t, p)))) {
      review('significance', m.index, m[0], '没有找到与这里的检验数值和比较符号相符的原始结果。')
    }
  }
  const contrary = evidence.some(e => e.contrary)
  if (!supporting.some(e => e.significant) || contrary) {
    for (const m of affirmative(text, significance)) {
      review('significance', m.index, m[0], contrary ?
        '记录里的检验结果与这处表述可能不符，请回查原检验和判据。' : '请回查对应的检验结果和预设阈值，确认差异是否达到显著水平。')
    }
  }
  for (const m of affirmative(text, scope)) {
    report('scope', m.index, m[0], '这处把结论推及更大范围，请回看样本选择和适用条件。')
  }
}
