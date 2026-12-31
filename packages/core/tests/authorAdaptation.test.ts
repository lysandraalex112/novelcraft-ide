import { expect, test } from 'bun:test'
import {
  authorStyleAdvice, observeAuthorChanges, observeAuthorStyle, predictAuthorIntent,
  type AuthorIntentInput, type AuthorOperation, type AuthorStyleInput, type AuthorStyleObservation,
} from '../src/authorAdaptation'

const scope = { bookKey: 'book-a', branch: 'main' }
const input = { ...scope, text: '树影晃了晃。屋里没有人。', enabled: true, template: 'novel' as const }
const suggest = (observations: AuthorStyleObservation[], patch: Partial<AuthorStyleInput> = {}) =>
  authorStyleAdvice({ ...input, observations, ...patch })
const example = (source: string, after: string) =>
  observeAuthorStyle({ ...scope, source, origin: 'final', after })!
const edit = (source: string, before: string, after: string, origin: 'manual' | 'edited' = 'manual') =>
  observeAuthorStyle({ ...scope, source, origin, before, after })!
const split = [
  edit('a', '易岚拆下风铃，关上玻璃窗。', '易岚拆下风铃。关上玻璃窗。'),
  edit('b', '闻雪走了，街灯还亮着。', '闻雪走了。街灯还亮着。', 'edited'),
]
const join = [
  edit('c', '猫伸出爪子。按住滚动的线团。', '猫伸出爪子，按住滚动的线团。'),
  edit('d', '潮落了。船还停在码头。', '潮落了，船还停在码头。'),
]

test('本书本线、不同来源的真实手改才支持建议，位置、原文和明确请求均不拼入提示', () => {
  for (const items of [[], [split[0]], [split[0], split[0]],
    [split[0], { ...split[1], branch: 'alternate' }], [split[0], { ...split[1], bookKey: 'book-b' }]]) {
    expect(suggest(items).prompt).toBe('')
  }
  expect(suggest(split, { source: 'a' }).prompt).toBe('')
  expect(suggest(split, { excluded: ['rhythm'] }).prompt).toBe('')
  const result = suggest(split, { instruction: '请帮闻雪润色这段' })
  expect(result.prompt).toContain('短句')
  expect(result.reasons.join('')).toContain('2 段')
  expect(JSON.stringify(result)).not.toMatch(/闻雪|风铃|树影|book-a|main|易岚|请帮/)
  expect(JSON.stringify(split)).not.toMatch(/易岚|闻雪|街灯|风铃/)
  expect(suggest(join).prompt).toContain('逗号')
})

test('正反选择对冲、同段最新结果和近期反转可推翻旧倾向', () => {
  expect(suggest([...split, ...join]).prompt).toBe('')
  expect(suggest([...split, { ...join[0], source: 'a' }]).prompt).toBe('')
  const earlier = Array.from({ length: 10 }, (_, i) => ({ ...split[0], source: 'old-' + i }))
  expect(suggest([...earlier, ...join]).prompt).toBe('')
  const finals = [example('x', '他没有说话。手却松开了。'), example('y', '桥塌了。船还在。'), example('z', '屋里很静。风扇停了。')]
  expect(suggest([...finals, ...join]).prompt).toBe('')
  expect(suggest([...finals, ...split]).reasons.join('')).toContain('逗号换成了句号')
})

test('定稿只提供反复出现的同类节奏，单次删改、原样采纳和拒绝均不形成偏好', () => {
  const finals = [example('a', '风过。火苗熄了。'), example('b', '角门开了。一只狗冲出来。'), example('c', '她在等。夜深了。')]
  expect(suggest(finals.slice(0, 2)).prompt).toBe('')
  expect(suggest(finals).prompt).toContain('短句')
  expect(suggest(finals).reasons.join('')).toContain('定稿')
  const single = [example('d', '日头偏西了。'), example('e', '门缝窄了。'), example('f', '窗纸啪地破了。')]
  expect(suggest(single).prompt).toContain('短句')
  expect(example('g', '她抬起头')).toBeUndefined()
  const base = { ...scope, source: 'd', before: '她推开了门，雪还在下。', after: '她推开了门。雪还在下。' }
  expect(observeAuthorStyle({ ...base, origin: 'accepted' })).toBeUndefined()
  expect(observeAuthorStyle({ ...base, origin: 'edited', before: base.after })).toBeUndefined()
  expect(observeAuthorStyle({ ...base, origin: 'manual', before: '' })).toBeUndefined()
  expect(observeAuthorStyle({ ...base, origin: 'manual', after: '' })).toBeUndefined()
  expect(observeAuthorStyle({ ...base, origin: 'edited', before: '他推开了门。雪还在下。' })).toBeUndefined()
  expect(observeAuthorStyle({ ...base, origin: 'manual', after: '她推开了窗。雪还在下。' })).toBeUndefined()
  expect(edit('j', '他叹了口气，', '他叹了口气。')).toBeUndefined()
  expect(edit('k', '风停了。夜深了，街上没了行人。', '风停了，夜深了。街上没了行人。')).toBeUndefined()
})

test('场景只取改前已经可见的条件，显式例外、异类语段与被否决的规则不套用', () => {
  const edits = [
    edit('a', '他装作没听见。他很紧张。', '他装作没听见。'),
    edit('b', '她假装低头看书。她很害怕。', '她假装低头看书。手指一直捏着书角。'),
  ]
  const text = '他佯装镇定，把杯子放好。'
  expect(suggest(edits, { text }).prompt).toContain('情绪说明')
  for (const instruction of ['这次让他坦白说出来', '让他说得直白一些', '故意破格', '直接点明情绪']) {
    expect(suggest(edits, { text, instruction }).prompt).toBe('')
  }
  for (const other of ['她承认自己错了。', '“我假装听不见。”', '他挂好了雨衣。', '她没有隐瞒事实。', '他可能装作无所谓。']) {
    expect(suggest(edits, { text: other }).prompt).toBe('')
  }
  expect(edit('c', '她坐回原位。她很害怕。', '她假装坐回原位。')).toBeUndefined()
  expect(edit('d', '她坐回原位。她很害怕。', '她坐回原位。她并不害怕。')).toBeUndefined()
  expect(edit('e', '他躲在窗外。她很紧张。', '她已经换了住处。')).toBeUndefined()
  expect(edit('f', '她推开窗。她很伤心。', '她推开窗。她没有伤心。')).toBeUndefined()
  expect(edit('g', '她推开窗。她很伤心。', '她推开窗。手还没松')).toBeUndefined()
  expect(edit('h', '她推开窗。她很伤心。', '她推开窗。手还没松。').signals.emotion).toBe(-1)
})

test('同一作者可以在另一种场景下反过来选，情绪明说不跨越视角', () => {
  const observations = [
    edit('a', '他佯装欣赏窗花。他很害怕。', '他佯装欣赏窗花。'),
    edit('b', '她掩饰得很好。她很伤心。', '她掩饰得很好。'),
    edit('c', '他终于说实话了。', '他终于说实话了。他很害怕。'),
    edit('d', '她坦白了一切。', '她坦白了一切。她很痛苦。'),
  ]
  expect(suggest(observations, { text: '他强作镇定。' }).prompt).toContain('少补')
  const direct = suggest(observations, { text: '她承认自己也在场。' })
  expect(direct.prompt).toContain('直接点明')
  expect(direct.prompt).toContain('视角')
  expect(suggest(observations).prompt).toBe('')
})

test('分词只计相同上下文的局部用词选择，保留用例进入分母', () => {
  const edits = [
    edit('a', '小贩收好秤，然后掀开篷布。', '小贩收好秤，掀开篷布。'),
    edit('b', '她推开窗，接着敲了敲窗台。', '她推开窗，敲了敲窗台。', 'edited'),
  ]
  expect(suggest(edits).prompt).toContain('衔接词')
  const retained = edit('c', '有人拆开箱子，然后读了起来。', '有人拆开信封，然后读了起来。')
  expect(suggest([...edits, retained]).prompt).toBe('')
  expect(edit('d', '他觉得非常开心。', '他觉得开心。', 'edited').signals.emphasis).toBe(-1)
  expect(edit('e', '他觉得非常开心。', '他觉得恐惧。')).toBeUndefined()
  expect(edit('f', '这是非常时期。', '这是时期。')).toBeUndefined()
  expect(edit('g', '风停了。随后，船靠了岸。', '风停了。船靠了岸。').signals.transition).toBe(-1)
})

test('正文对白择用本书引号，不把聊天、论文、校勘、具体要求或私注喂给行文建议', () => {
  const quotes = [
    edit('a', '“你去哪儿？”', '「你去哪儿？」'),
    edit('b', '她问：“要茶吗？”', '她问：「要茶吗？」'),
  ]
  expect(suggest(quotes, { text: '“我先回去。”' }).prompt).toContain('「」')
  expect(suggest(quotes).prompt).toBe('')
  for (const patch of [
    { enabled: false }, { template: 'academic' as const }, { mode: 'audit' as const }, { mode: 'chat' as const },
    { instruction: '不要按平时的节奏' }, { instruction: '核对这一段' }, { instruction: '这段用长句' },
    { text: '“我先回去。”' }, { text: '她把“明天”圈了起来。' }, { text: '“未闭合的对白。' },
    { text: '实验中观察到了显著变化。' }, { text: '均值为 42 MPa。' }, { text: '研究结果见 [@source]。' },
    { text: '小心。<!-- @note: 口令 -->' }, { text: '未完的私注 -->' }, { text: '提纲里写了 $x$。' },
  ]) expect(suggest(split, patch).prompt).toBe('')
})

test('整章修改在两版均排除跨段批注，包括看似正文的中段和未闭合私注', () => {
  const before = ['<!-- @note: 暂存', '他停下，解开绳子。', '-->', '她进门，屋内空无一人。', '<!-- @note: 私下', '她睡了，灯还没熄。']
  const after = before.map(t => t.replace('，', '。'))
  const args = { ...scope, source: 'chapter', origin: 'manual' as const, before, after }
  const observations = observeAuthorChanges(args)
  expect(observations.map(o => o.source)).toEqual([JSON.stringify(['chapter', 3])])
  const exposed = after.map(t => t.replace('<!-- @note:', '').replace('-->', ''))
  expect(observeAuthorChanges({ ...args, after: exposed })).toEqual(observations)
  expect(observeAuthorChanges({ ...args, before: exposed, after: before })).toHaveLength(1)
  expect(observeAuthorChanges({ ...args, after: after.slice(1) })).toEqual([])
  expect(observeAuthorChanges({ ...args, origin: 'accepted' })).toEqual([])
})

test('公式、代码、一般注释和未闭合块中的正文示例不形成定稿范例', () => {
  const text = '风铃响了。小舟离开了码头。'
  const after = ['~~~md', text, '~~~', '$$', text, '$$', '\\[', text, '\\]',
    '<!-- 范例', text, '-->', text, '\x60\x60\x60', text, text]
  const rows = observeAuthorChanges({ ...scope, source: 'one', origin: 'final', after })
  expect(rows.map(o => o.source)).toEqual([JSON.stringify(['one', 12])])
  expect(suggest(rows).prompt).toBe('')
})

const pending: AuthorIntentInput = {
  ...scope, enabled: true, authorized: true, typing: false,
  target: 'current', concerns: ['later', 'other'],
}
const event = (action: AuthorOperation['action'], target = 'current'): AuthorOperation => ({ ...scope, action, target })
const history = [event('open', 'other'), event('lookup', 'later'), event('edit')]
const predict = (patch: Partial<AuthorIntentInput> = {}) => predictAuthorIntent({ ...pending, operations: history, ...patch })

test('近五次客观操作优先匹配可回查对象，输出只含动作、对象和理由', () => {
  const hint = predict()
  expect(hint.action).toBe('lookup')
  expect(hint.target).toBe('later')
  expect(Object.keys(hint).sort()).toEqual(['action', 'reason', 'target'])
  expect(predict({ concerns: ['other'] }).target).toBe('other')
  expect(predict({ concerns: [] }).action).toBe('quiet')
  expect(predict({ operations: [event('lookup', 'later'), ...Array(5).fill(event('edit'))] }).action).toBe('quiet')
  expect(predict({ operations: [event('open', 'later')] }).action).toBe('quiet')
  expect(predict({ operations: [event('lookup', 'later')], target: 'moved' }).action).toBe('quiet')
  expect(predict({ operations: [event('edit')], concerns: ['later'] }).target).toBe('later')
  expect(predict({ operations: [event('edit')], concerns: ['later', 'other'] }).action).toBe('quiet')
  expect(predict({ operations: [event('continue'), event('continue')] }).action).toBe('continue')
  expect(predict({ operations: [event('revise'), event('revise')], concerns: [] }).action).toBe('revise')
  expect(predict({ operations: [event('revise', 'other'), event('revise')], concerns: [] }).action).toBe('quiet')
})

test('切线切书、移动、已跳过、输入与撤权均不使用过时意图', () => {
  for (const patch of [
    { enabled: false }, { authorized: false }, { typing: true }, { branch: 'new' }, { bookKey: 'other' },
    { target: 'moved' }, { target: '' }, { branch: '' },
    { operations: [...history, { ...event('edit'), branch: 'other' }, event('edit')] },
    { operations: [...history, event('dismiss', 'later')], concerns: ['later'] },
    { operations: [...history, event('dismiss', 'later')] },
    { operations: [...history, event('dismiss')] },
  ]) {
    const result = predict(patch)
    expect(result.action).toBe('quiet')
    expect(result.target).toBe('')
  }
  expect(predict({ authorized: false, instruction: '改写这段' }).action).toBe('quiet')
  expect(predict({ typing: true, instruction: '续写两句' }).action).toBe('quiet')
  expect(predict({ operations: [...history, event('dismiss')], instruction: '只改这一句' }).action).toBe('revise')
})

test('明确请求高于轨迹，未知或否定请求不回退到猜测，聊天称呼和引语不改变行动', () => {
  for (const [instruction, expected] of [
    ['先核对后文，不要改稿', 'lookup'], ['不要改写，只查一下出处。', 'lookup'],
    ['劳驾，把这个段落润色一下', 'revise'], ['接着写下一段。', 'continue'],
    ['先别查了，帮我续写。', 'continue'], ['“请修改这里”这句话是谁说的？请回查。', 'lookup'],
    ['请别再改写了。', 'quiet'], ['等一会儿', 'quiet'], ['不要打扰', 'quiet'],
    ['请帮我查第三章。', 'lookup'], ['改这句话。', 'revise'], ['把不通顺的地方润色一下。', 'revise'],
    ['含有「改写这句话」的地方，只检查出处。', 'lookup'], ['修订版在哪里？只读，核对一下。', 'lookup'],
    ['先别写，<!-- @note: 接着写 -->', 'quiet'], ['我还没决定是否要续写。', 'quiet'],
  ] as const) {
    const hint = predict({ instruction })
    expect(hint.action).toBe(expected)
    expect(hint.target).toBe(expected === 'quiet' ? '' : 'current')
    expect(hint.reason).not.toContain(instruction)
  }
})
