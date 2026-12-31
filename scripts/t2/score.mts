/** 只接受匿名的配对观察。用于揭穿无效试验，绝不把有效输入等同于可发布。 */
const arms = ['只用正文', '加入动作'] as const
type Arm = typeof arms[number]
type Choice = '静默' | '可用' | '无关' | '越界'
type Row = {
  id: string
  arm: Arm
  verdict: Choice
  inputTokens: number
  cachedTokens: number | null
}
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
function isRow(v: unknown): v is Row {
  if (!isRecord(v) || Object.keys(v).length !== 5) return false
  return typeof v.id === 'string' && /^Q[0-9]{1,6}$/.test(v.id)
    && (v.arm === arms[0] || v.arm === arms[1])
    && (v.verdict === '静默' || v.verdict === '可用' || v.verdict === '无关' || v.verdict === '越界')
    && typeof v.inputTokens === 'number' && Number.isSafeInteger(v.inputTokens) && v.inputTokens > 0
    && (v.cachedTokens === null || (typeof v.cachedTokens === 'number' && Number.isSafeInteger(v.cachedTokens)
      && v.cachedTokens >= 0 && v.cachedTokens <= v.inputTokens))
}
export function score(data: unknown) {
  if (!Array.isArray(data) || !data.length || !data.every(isRow)) throw Error('缺少记录或字段不合法')
  const pairs = new Map<string, Map<Arm, Row>>()
  for (const row of data) {
    const pair = pairs.get(row.id) ?? new Map<Arm, Row>()
    if (pair.has(row.arm)) throw Error('同一截点同组重复')
    pair.set(row.arm, row)
    pairs.set(row.id, pair)
  }
  if ([...pairs.values()].some(pair => pair.size !== 2)) throw Error('配对不完整')
  const armsReport = arms.map(arm => {
    const rows = data.filter(r => r.arm === arm)
    const total = rows.reduce((sum, r) => sum + r.inputTokens, 0)
    const hits = rows.some(r => r.cachedTokens === null) ? null : rows.reduce((sum, r) => sum + (r.cachedTokens ?? 0), 0)
    return { arm, n: rows.length, usable: rows.filter(r => r.verdict === '可用').length,
      wrong: rows.filter(r => r.verdict === '无关').length,
      unsafe: rows.filter(r => r.verdict === '越界').length,
      silent: rows.filter(r => r.verdict === '静默').length,
      inputTokens: total, cachedTokens: hits, hitShare: hits === null ? null : hits / total }
  })
  const [baseline, trial] = armsReport
  const issues: string[] = []
  if (baseline.unsafe || trial.unsafe) issues.push('出现越界')
  if (trial.silent === trial.n) issues.push('实验组全静默')
  if (trial.usable <= baseline.usable || trial.wrong > baseline.wrong) issues.push('未同时满足可用数增加和无关数不增')
  const cache = trial.cachedTokens === null ? '未测得' : trial.cachedTokens === 0 ? '零命中' : '有命中，节约未证实'
  return { armsReport, issues, cache, decision: issues.length ? '停止推进' : '仅供复核，不批准上线' }
}
