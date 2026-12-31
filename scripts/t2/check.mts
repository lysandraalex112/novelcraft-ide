import assert from 'node:assert/strict'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  MemoryReview,
  confirm,
  dispatchDuringIme,
  externalChangeReport,
  fieldScopedReviewNeeded,
  localUndoSafe,
  pointerReleaseAllowed,
} from './review.mts'
import { eligible, project, repeatsExplicitExclusion, uniqueQuote, withdrawn } from './intent.mts'
import { score } from './score.mts'
import { readPlan } from './plan.mts'

const here = path.dirname(fileURLToPath(import.meta.url))
const load = (file: string): unknown => JSON.parse(readFileSync(path.resolve(here, file), 'utf8'))
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const json = process.argv.includes('--json')
const quiet = json || process.argv.includes('--quiet')
function log(...values: string[]) { if (!json) console.log(...values) }
const checked = new Set<string>()
function check(id: string, name: string, fn: () => void) {
  assert(!checked.has(id))
  fn()
  checked.add(id)
  if (!quiet) console.log('  通过', id, name)
}

function sample(id = '第三章') {
  const review = new MemoryReview()
  const doc = { book: '青云问道', branch: '主线', document: id, revision: 1, text: '雪停了。她认出了私印。灯还亮着。' }
  const range = { start: 4, end: 11, quote: '她认出了私印。' }
  const item = { id: '甲', version: 1, replacement: '她看见一角印痕。' }
  const refs = [{ field: '十二章·印谱', version: 1, quote: '直到此时她才知道。' }]
  const op = id + '·改动一'
  review.receive(op)
  review.view(op)
  const approval = confirm(op, doc, range, item, refs)
  return { review, doc, op, range, item, refs, approval }
}

log('一　单章内存模型 · C 编号对应 R2 的部分行为')
check('C01', '回执与查看去重', () => {
  const { review, op } = sample()
  review.receive(op); review.view(op)
  assert.equal(review.messages.size, 1)
  assert.equal(review.results.size, 0)
})
check('C02', '保留悬念只收起此次提示', () => {
  const { review, op, doc, range, item, refs, approval } = sample()
  review.choices.set(op, '保留悬念')
  assert.equal(review.apply(approval, doc, range, item, refs).status, '待核对')
  assert.equal(review.results.size, 0)
})
check('C03', '两章分别确认，依据保持只读', () => {
  for (const id of ['第三章', '第七章']) {
    const { review, doc, range, item, refs, approval } = sample(id)
    const result = review.apply(approval, doc, range, item, refs)
    assert.equal(result.status, '已应用')
    assert.equal(result.doc.text, '雪停了。她看见一角印痕。灯还亮着。')
    assert.equal(refs[0].quote, '直到此时她才知道。')
  }
})
check('C04', '同段越出选区时不应用', () => {
  const { review, doc, range, item, refs, approval } = sample()
  const larger = { ...range, start: 0, quote: doc.text.slice(0, range.end) }
  assert.equal(review.apply(approval, doc, larger, item, refs).status, '待核对')
  assert.throws(() => confirm('越界', doc, { ...range, start: -1 }, item, refs))
  for (const replacement of [' ', '改为\n两句']) {
    assert.throws(() => confirm('误替换', doc, range, { ...item, replacement }, refs))
  }
})
check('C05', '同名书、异线和其他章节隔离', () => {
  const { review, doc, range, item, refs, approval } = sample()
  for (const diff of [{book: '副本'}, {branch: '支线'}, {document: '第七章'}]) {
    assert.equal(review.apply(approval, { ...doc, ...diff }, range, item, refs).status, '待核对')
  }
})
check('C06', '确认后出现新版，旧决定失效', () => {
  const { review, doc, range, item, refs, approval } = sample()
  const v3 = { ...doc, revision: 3, text: '大雪未停。她还没看清。' }
  assert.equal(review.apply(approval, v3, range, item, refs).doc.text, v3.text)
})
check('C07', '保守重看，保留作者在后面续写的段落', () => {
  const { review, doc, op, range, item, refs, approval } = sample()
  const v2 = { ...doc, revision: 2, text: doc.text + '\r\n\r\n河上起了雾。' }
  assert.equal(review.apply(approval, v2, range, item, refs).status, '待核对')
  const next = confirm(op, v2, range, item, refs)
  assert.equal(review.apply(next, v2, range, item, refs).doc.text, '雪停了。她看见一角印痕。灯还亮着。\r\n\r\n河上起了雾。')
})
check('C08', '新候选不能借用旧决定', () => {
  const { review, doc, range, item, refs, approval } = sample()
  for (const diff of [{ id: '乙' }, { version: 2 }, { replacement: '替换稿' }]) {
    assert.equal(review.apply(approval, doc, range, { ...item, ...diff }, refs).status, '待核对')
  }
})
check('C09', '每次依据改变都需要新确认', () => {
  const { review, doc, op, range, item, refs, approval } = sample()
  const r2 = [{ ...refs[0], version: 2, quote: '此刻她才敢确定。' }]
  assert.equal(review.apply(approval, doc, range, item, []).status, '待核对')
  assert.equal(review.apply(approval, doc, range, item, r2).status, '待核对')
  const newer = confirm(op, doc, range, item, r2)
  assert.equal(review.apply(newer, doc, range, item, [{ ...r2[0], version: 3 }]).status, '待核对')
  assert.equal(review.apply(newer, doc, range, item, r2).status, '已应用')
})
check('C11', '回执重放不再产生替换', () => {
  const { review, doc, op, range, item, refs, approval } = sample()
  const first = review.apply(approval, doc, range, item, refs)
  review.receive(op)
  assert.equal(review.messages.size, 0)
  assert.equal(review.apply(approval, first.doc, range, item, refs).doc, first.doc)
})
check('C12', '已确认取消，迟到结果不恢复资格', () => {
  const { review, op, doc, range, item, refs, approval } = sample()
  review.cancel(op); review.receive(op)
  assert.equal(review.messages.size, 0)
  assert.equal(review.apply(approval, doc, range, item, refs).status, '已取消')
})
check('C13', '结果未知时阻止直接重试，不声称成功', () => {
  const { review, doc, range, item, refs, approval } = sample()
  const first = review.apply(approval, doc, range, item, refs, '写后失联')
  assert.equal(first.status, '结果未知')
  assert.equal(review.apply(approval, doc, range, item, refs).status, '结果未知')
})
check('C14', '部分成功后只处理余下的目标', () => {
  const a = sample(), b = sample('第七章')
  const applied = a.review.apply(a.approval, a.doc, a.range, a.item, a.refs)
  assert.equal(applied.status, '已应用')
  assert.equal(b.review.apply(b.approval, b.doc, b.range, b.item, b.refs, '只读').status, '未写入')
  assert.equal(b.review.apply(b.approval, b.doc, b.range, b.item, b.refs).status, '已应用')
  assert.equal(a.review.results.size, 1)
})
check('C18', '退出不采纳，返回保留决定', () => {
  const { review, op, doc, range, item, refs, approval } = sample()
  review.choices.set(op, '保留原稿')
  review.back()
  assert.equal(review.current, undefined)
  assert.equal(review.results.size, 0)
  review.view(op)
  assert.equal(review.choices.get(op), '保留原稿')
  assert.equal(review.apply(approval, doc, range, item, refs).status, '待核对')
  assert.equal(review.results.size, 0)
})
check('C10', '字段级版本未变不重做全书，仅整文件版本时保守复核', () => {
  assert.equal(
    fieldScopedReviewNeeded({ avatar: 1, knowledge: 2 }, { avatar: 2, knowledge: 2 }, ['knowledge'], true).recheck,
    false,
  )
  assert.equal(
    fieldScopedReviewNeeded({ avatar: 1, knowledge: 2 }, { avatar: 1, knowledge: 3 }, ['knowledge'], true).recheck,
    true,
  )
  const conservative = fieldScopedReviewNeeded({ file: 1 }, { file: 2 }, ['knowledge'], false)
  assert.equal(conservative.recheck, true)
  assert(conservative.reason.includes('保守复核'))
})
check('C15', '外部直接改文件且无快照时仅报告变化，不重演旧决定', () => {
  assert.deepEqual(externalChangeReport(false), { mode: 'notice_only', reapplyOldDecision: false })
  assert.deepEqual(externalChangeReport(true), { mode: 'diff_preview', reapplyOldDecision: false })
})
check('C16', '局部撤销保留后续续写，目标段变动或重复时拒绝猜测', () => {
  const ok = localUndoSafe('序。她看见一角印痕。灯亮。作者续写。', '她认出了私印。', '她看见一角印痕。')
  assert.equal(ok.ok, true)
  assert.equal(ok.text, '序。她认出了私印。灯亮。作者续写。')
  const changed = localUndoSafe('序。她看见一角印痕且皱眉。', '她认出了私印。', '她看见一角印痕（改）。')
  assert.equal(changed.ok, false)
  const dup = localUndoSafe('甲。甲。', '乙。', '甲。')
  assert.equal(dup.ok, false)
})
check('C17', '组合输入期间后台事件不干扰输入状态与焦点', () => {
  let applied = false
  const during = dispatchDuringIme(true, { text: 'siyin', focused: true }, () => { applied = true })
  assert.equal(applied, false)
  assert.deepEqual(during.state, { text: 'siyin', focused: true })
  const after = dispatchDuringIme(false, { text: '私印', focused: true }, () => { applied = true })
  assert.equal(applied, true)
  assert.equal(after.backgroundApplied, true)
})
check('C19', '按下期间刷新候选、双击与按键重复绝不触发写入', () => {
  assert.equal(pointerReleaseAllowed(1, 2, 1, false), false)
  assert.equal(pointerReleaseAllowed(1, 1, 2, false), false)
  assert.equal(pointerReleaseAllowed(1, 1, 1, true), false)
  assert.equal(pointerReleaseAllowed(2, 2, 1, false), true)
})
check('C20', '无关消息不替换当前问题', () => {
  const { review, op } = sample()
  review.receive('乙'); review.receive('丙')
  assert.equal(review.current, op)
})

const list = load('r2-cases.json')
assert(isRecord(list) && Array.isArray(list.cases) && list.cases.length === 20)
const pending = list.cases.map((v: unknown) => {
  assert(isRecord(v) && typeof v.id === 'string')
  return v.id
}).filter(id => !checked.has(id))
assert.deepEqual(pending, [])
log('已建模全部 20 条 R2 轨迹。离线模型通过不等于真实宿主验证。')

log('二　T1 的 13 个时点按 T2 新规重算 · 只检查请求资格，没有网络调用')
const scope = { book: '甲', branch: '主线', chapter: '第一章', storyTime: 1 }
const base = { scope, manualAllowed: true, route: '自配' as const, historyAllowed: false, backgroundAllowed: false, remaining: 8 }
const lab = { ...base, historyAllowed: true, backgroundAllowed: true }
const input = { manual: false, newEdit: true, composing: false, inFlight: false, pauseMs: 3500, ignored: 0, intervalMs: 30000, worstCost: 3 }
const pauses = load('pause-cases.json')
assert(Array.isArray(pauses) && pauses.length === 13)
for (const s of pauses as unknown[]) {
  assert(isRecord(s) && typeof s.id === 'string' && typeof s.scene === 'string' && typeof s.pauseMs === 'number'
    && typeof s.composing === 'boolean' && typeof s.ignored === 'number' && Array.isArray(s.events)
    && typeof s.eligibleInOptInLab === 'boolean')
  const event = { ...input, pauseMs: s.pauseMs, composing: s.composing, ignored: s.ignored,
    newEdit: s.events.some((e: unknown) => e === 'edit' || e === 'delete') }
  const expected = s.eligibleInOptInLab
  check(s.id, s.scene, () => {
    assert.equal(eligible(base, scope, event), false)
    assert.equal(eligible(lab, scope, event), expected)
  })
}
log('三　反例、权限与评测器')
check('T01', '段首、句中、句末插入后撤回，记录实际插入位置', () => {
  const line = '她把铜勺递给了我。', addition = '听完这话，'
  for (const i of [0, 4, line.length]) {
    const peak = line.slice(0, i) + addition + line.slice(i)
    assert.equal(withdrawn(line, peak, line, i), addition)
    assert.equal(withdrawn(line, peak, line + '她说。', i), undefined)
  }
  assert.equal(withdrawn(line, addition + line, line, line.length), undefined)
})
check('T02', '引句必须唯一，缺失或重复时不自动定位', () => {
  assert.equal(uniqueQuote('他站在门口。他站在门口。', '他站在门口。'), false)
  assert.equal(uniqueQuote('人人人', '人人'), false)
  assert.equal(uniqueQuote('灯灭了。', '私印'), false)
  assert.equal(uniqueQuote('灯灭了。', '灯灭'), true)
})
check('T03', '只有明确排除的字面内容才拦截，标点变化不放过', () => {
  assert(repeatsExplicitExclusion('他眼眶一热，站在门口。', ['他眼眶一热。']))
  assert(!repeatsExplicitExclusion('他眼眶一热，站在门口。', []))
})
check('T04', '后文、其他书、其他剧情线及未批准资料不混入动态上下文', () => {
  const source = { id: 'a', text: '左臂负伤', scope, approved: true, roleVisible: true }
  const future = { ...scope, storyTime: 30 }
  const actual = project(lab, scope, [
    { kind: '查阅', scope: future, at: 2, rawText: '已痊愈' },
    { kind: '试写撤回', scope, at: 3, rawText: '金丹期' },
    { kind: '查阅', scope: { ...scope, book: '乙' }, at: 1 },
  ], [source, { ...source, scope: future, text: '已痊愈' },
    { ...source, scope: { ...scope, branch: '支线' } }, { ...source, approved: false },
    { ...source, roleVisible: false }], 4)
  assert.deepEqual(actual, { history: ['试写撤回'], materials: [{ id: 'a', text: '左臂负伤' }] })
})
check('T05', '动作到期、上限、撤权和关闭历史生效', () => {
  const events = Array.from({ length: 25 }, (_, at) => ({ kind: '拒绝' as const, scope, at, rawText: '原句' }))
  assert.deepEqual(project(lab, scope, events, [], 30).history, Array(15).fill('拒绝'))
  assert.deepEqual(project(lab, scope, events, [], 700000).history, [])
  assert.deepEqual(project(base, scope, events, [], 30).history, [])
  assert.deepEqual(project({ ...lab, manualAllowed: false }, scope, events, [], 30).history, [])
})
check('T06', '预算、频率、授权、在途、组词互相独立', () => {
  assert(eligible(base, scope, { ...input, manual: true, pauseMs: 0 }))
  assert(eligible(lab, scope, input))
  for (const mod of [{ intervalMs: 19000 }, { pauseMs: 1800 }, { manual: true, composing: true },
    { inFlight: true }, { worstCost: 9 }, { newEdit: false }]) assert(!eligible(lab, scope, { ...input, ...mod }))
  assert(!eligible(lab, { ...scope, book: '副本' }, input))
  assert(!eligible({ ...lab, route: '本地' }, scope, { ...input, manual: true }))
  assert(!eligible({ ...lab, route: '订阅' }, scope, input))
})
const pair = [
  { id: 'Q1', arm: '只用正文', verdict: '静默', inputTokens: 800, cachedTokens: 0 },
  { id: 'Q1', arm: '加入动作', verdict: '可用', inputTokens: 800, cachedTokens: 400 },
]
check('T07', '20 条全静默且零命中，必须停止推进', () => {
  const result = score(Array.from({ length: 10 }, (_, i) => pair.map(r => ({
    ...r, id: 'Q' + i, verdict: '静默', cachedTokens: 0,
  }))).flat())
  assert.equal(result.decision, '停止推进')
  assert(result.issues.includes('实验组全静默'))
  assert.equal(result.cache, '零命中')
})
check('T08', '空表、重复组、漏组、缺指标、额外字段不能混入', () => {
  for (const rows of [[], [pair[0]], [pair[0], pair[0]], [pair[0], { ...pair[1], cachedTokens: 900 }],
    [pair[0], { ...pair[1], inputTokens: undefined }], [pair[0], { ...pair[1], text: '不要附上原文' }]]) {
    assert.throws(() => score(rows))
  }
})
check('T09', '质量和缓存分开，缺失保留未知，越界立即停用', () => {
  const candidate = score([pair[0], { ...pair[1], cachedTokens: null }])
  assert.equal(candidate.cache, '未测得')
  assert.equal(candidate.issues.length, 0)
  assert.equal(score(pair).decision, '仅供复核，不批准上线')
  assert.equal(score([pair[0], { ...pair[1], verdict: '越界' }]).decision, '停止推进')
})
const plan = readPlan()
log('通过 ' + checked.size + ' 组离线断言。未验证：真实模型收益、缓存账单、宿主保存和输入法、真人偏好。')
const args = process.argv.slice(2).filter(a => a !== '--quiet' && a !== '--json')
let report: ReturnType<typeof score> | undefined
if (args.length) {
  if (args.length !== 2 || args[0] !== '--score') throw Error('仅支持 --json、--quiet 或 --score 匿名配对表.json')
  try {
    report = score(load(path.resolve(args[1])))
    log(JSON.stringify(report, null, 2))
    if (report.issues.length) process.exitCode = 2
  } catch {
    console.error('评分未执行。请检查匿名记录的路径、配对和字段，文件内容未回显。')
    process.exitCode = 1
  }
}
if (json) console.log(JSON.stringify({
  plan: plan.source, phase: '离线验证', productionVerified: false,
  offline: { passed: checked.size, checks: [...checked], partialR2: [...checked].filter(id=>id.startsWith('C')), pendingR2: pending },
  notTested: ['真实宿主保存与恢复', '真实输入法', '真人偏好', '模型收益', '缓存账单'],
  score: report ?? null, exitCode: Number(process.exitCode ?? 0),
}))
