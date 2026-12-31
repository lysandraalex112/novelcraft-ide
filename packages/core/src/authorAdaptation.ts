import { protectedParagraphs, resemblesCredential } from './authorPrivacy'
import { segmentWords, splitSentences } from './diff'
import { requestedAction, validAuthorKey, type AuthorScope } from './authorIntent'

export { predictAuthorIntent } from './authorIntent'
export type { AuthorIntent, AuthorIntentInput, AuthorOperation, AuthorScope } from './authorIntent'

type Origin = 'final' | 'manual' | 'edited' | 'accepted'
type Scene = '叙述' | '对白' | '含掩饰用语的叙述' | '含坦白用语的叙述'
export type AuthorStyleFeature = 'emotion' | 'transition' | 'emphasis' | 'rhythm' | 'quotes'
// Opposite choices are -1 and +1. Zero records a retained form or a mixed
// example. An absent feature means there was no comparable opportunity.
type Signals = Partial<Record<AuthorStyleFeature, -1 | 0 | 1>>
type Sample = AuthorScope & { source: string; origin: Origin }
export type AuthorStyleObservation = AuthorScope & {
  source: string
  origin: Exclude<Origin, 'accepted'>
  scene: Scene
  signals: Signals
}
export type AuthorStyleInput = AuthorScope & {
  enabled: boolean
  template: 'novel' | 'academic'
  mode?: 'compose' | 'audit' | 'chat'
  text: string
  instruction?: string
  /** Only currently permitted observations, oldest first. */
  observations: readonly AuthorStyleObservation[]
  /** If supplied, the paragraph being evaluated cannot testify for itself. */
  source?: string
  excluded?: readonly AuthorStyleFeature[]
}
export type AuthorStyleAdvice = { prompt: string; scene: string; reasons: string[] }

// Use only plain, complete public prose. Skip ambiguous fragments, research
// claims, citations, formulas, tables, front matter and author annotations.
function prose(raw: string): string {
  if (raw.length > 4000 || resemblesCredential(raw) ||
      /[^\p{Script=Han} 　，。！？、：；“”‘’「」『』（）…—·]/u.test(raw) ||
      /文献|引文|脚注|实验|数据|样本|统计|显著|均值|方差|置信|因果|对照组|研究表明|如图所示|如表所示/.test(raw)) return ''
  const text = raw.replace(/[ 　]/g, '')
  return /\p{Script=Han}/u.test(text) ? text : ''
}

function sceneOf(text: string): Scene | undefined {
  if (/[“”‘’「」『』]/.test(text)) {
    const pairs: Record<string, string> = { '“': '”', '‘': '’', '「': '」', '『': '』' }
    const stack: string[] = []
    for (const mark of text.match(/[“”‘’「」『』]/g) ?? []) {
      if (pairs[mark]) stack.push(pairs[mark])
      else if (stack.pop() !== mark) return
    }
    // A quoted name or work title alone is not a dialogue sample.
    if (!stack.length && /[。！？…][”’」』]|：[“「]/.test(text)) return '对白'
    return
  }
  // Abstain when the apparent condition is negated, reported or uncertain.
  if (/(?:不|没|未|并非|拒绝|不是|似乎|大概|也许|可能|听说).{0,3}(?:掩饰|佯装|假装|装作|强作|瞒着|隐瞒|坦白|坦言|承认|直说|和盘托出|说实话)/.test(text)) return
  const conceal = /掩饰|佯装|假装|装作|强作|瞒着|隐瞒/.test(text)
  const disclose = /坦白|坦言|承认|直说|和盘托出|说实话/.test(text)
  if (conceal && disclose) return
  return conceal ? '含掩饰用语的叙述' : disclose ? '含坦白用语的叙述' : '叙述'
}

function quoteChoice(text: string) {
  const curly = text.includes('“')
  const corner = text.includes('「')
  return curly === corner ? 0 : curly ? -1 : 1
}

function finalSignals(text: string, scene: Scene): Signals {
  const signals: Signals = {}
  if (scene === '对白') signals.quotes = quoteChoice(text)
  const sentences = splitSentences(text)
  if (/[。！？…][”」]?$/.test(text)) {
    const lengths = sentences.map(s => s.text.match(/\p{Script=Han}/gu)?.length ?? 0)
    if (lengths.every(n => n > 0) && (lengths.length > 1 || lengths[0] >= 3)) {
      const short = lengths.filter(n => n <= 12).length
      const long = lengths.filter(n => n >= 22).length
      signals.rhythm = short * 3 > lengths.length * 2 ? -1 : long * 3 > lengths.length * 2 ? 1 : 0
    }
  }
  return signals
}

// Only a separate, affirmative, explicit feeling after a preserved sentence.
// Do not model who felt it, infer motives, or infer emotions from gestures.
const emotionWord = /伤心|悲伤|悲痛|难过|难受|心虚|紧张|慌张|惊慌|害怕|恐惧|担心|焦虑|不安|愤怒|生气|气愤|失望|惭愧|羞愧|内疚|孤独|高兴|开心|欣喜|激动|兴奋|惊讶|委屈|无奈|痛苦|后悔/
const feeling = new RegExp(
  '^(?:他|她|我|自己)(?:心中|心里|内心)?(?:感到|觉得)?(?:格外|十分|非常|很|有些|颇为|特别)?' +
  '(?:' + emotionWord.source + ')(?:了|极了)?[。！]$',
)

function feelingChange(a: string, b: string, manual: boolean) {
  const left = splitSentences(a)
  const right = splitSentences(b)
  const end = left.at(-1)?.text ?? ''
  if (manual && left.length > 1 && right.length > 1 && end === right.at(-1)?.text && feeling.test(end)) return 0
  let i = 0
  while (left[i] && left[i].text === right[i]?.text) i++
  if (!i || left.length > i + 1 || right.length > i + 1) return
  const oldEnd = left[i]?.text ?? ''
  const newEnd = right[i]?.text ?? ''
  const before = feeling.test(oldEnd)
  const after = feeling.test(newEnd)
  if (before === after) return
  const other = before ? newEnd : oldEnd
  // A negated, attributed or otherwise rephrased feeling could be a fact
  // correction. An unfinished replacement is still an edit in progress.
  if (other && (!/[。！]$/.test(other) || emotionWord.test(other) ||
      /并非|不是|可能|似乎|也许|据说|大概|仿佛|情绪|心情/.test(other))) return
  return before ? -1 : 1
}

const transitions = new Set(['然后', '接着', '随后', '随即', '而后', '紧接着'])
const emphases = new Set(['非常', '格外', '极其', '相当', '颇为', '很是', '分外'])

function changedWords(a: string[], b: string[], group: Set<string>) {
  function isolate(words: string[]) {
    let count = 0
    const rest = words.filter((word, i) => {
      if (group.has(word)) { count++; return false }
      // A connective at the start of a sentence can carry its own comma.
      return !(group === transitions && word === '，' && group.has(words[i - 1]) &&
        (i === 1 || /[。！？]/.test(words[i - 2])))
    })
    return { count, text: rest.join('') }
  }
  const left = isolate(a)
  const right = isolate(b)
  if (left.count !== right.count && left.text === right.text) return left.count > right.count ? -1 : 1
  if (left.count && right.count) return 0
}

// A final comma corrected to a full stop is just completion. Count only
// unidirectional substitutions between complete pieces of otherwise identical text.
function rhythmChange(a: string, b: string) {
  if (a.length !== b.length) return
  let result: -1 | 1 | undefined
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue
    const change = a[i] === '，' && b[i] === '。' ? -1 : a[i] === '。' && b[i] === '，' ? 1 : 0
    if (!change || (result && change !== result) ||
        !/[\p{Script=Han}”」]/u.test(a[i - 1] ?? '') || !/[\p{Script=Han}“「]/u.test(a[i + 1] ?? '')) return
    result = change
  }
  return result
}

function changedSignals(a: string, b: string, scene: Scene, manual: boolean) {
  const signals: Signals = {}
  if (scene === '对白') {
    const normalized = (s: string) => s.replaceAll('「', '“').replaceAll('」', '”').replaceAll('『', '‘').replaceAll('』', '’')
    if (normalized(a) === normalized(b) && quoteChoice(a) !== quoteChoice(b)) signals.quotes = quoteChoice(b)
  } else {
    const change = feelingChange(a, b, manual)
    if (change !== undefined) signals.emotion = change
  }
  const rhythm = rhythmChange(a, b)
  if (rhythm) signals.rhythm = rhythm
  if (a.replace(/[，。]/g, '') !== b.replace(/[，。]/g, '')) {
    const left = segmentWords(a)
    const right = segmentWords(b)
    const transition = changedWords(left, right, transitions)
    const emphasis = /相当于|非常时期|非常手段|分外之/.test(a + b) ? undefined : changedWords(left, right, emphases)
    if (transition || (manual && transition === 0)) signals.transition = transition
    if (emphasis || (manual && emphasis === 0)) signals.emphasis = emphasis
  }
  return signals
}

/**
 * Called only on host-authorized, complete paragraphs. For edited suggestions
 * compare the delivered candidate with the author's actual adopted edit. Never
 * compare the old manuscript with the model's answer, even after acceptance.
 */
export function observeAuthorStyle(input: Sample & { before?: string; after: string }): AuthorStyleObservation | undefined {
  const { bookKey, branch, origin, source } = input
  if (!validAuthorKey(bookKey) || !validAuthorKey(branch) || !validAuthorKey(source) ||
      (origin !== 'final' && origin !== 'manual' && origin !== 'edited')) return
  const after = prose(input.after)
  const scene = after && sceneOf(after)
  if (!scene) return
  let signals: Signals
  if (origin === 'final') {
    signals = finalSignals(after, scene)
  } else {
    const before = prose(input.before ?? '')
    if (!before || before === after || sceneOf(before) !== scene) return
    signals = changedSignals(before, after, scene, origin === 'manual')
  }
  if (Object.keys(signals).length) return { bookKey, branch, source, origin, scene, signals }
}

/** Skip ambiguous paragraph alignment and private spans on either side. */
export function observeAuthorChanges(input: Sample & {
  before?: readonly string[]; after: readonly string[]
}): AuthorStyleObservation[] {
  const { bookKey, branch, origin, source, before = [], after } = input
  if (!validAuthorKey(source) || origin === 'accepted' || (origin !== 'final' && before.length !== after.length)) return []
  const hiddenBefore = protectedParagraphs(before)
  const hiddenAfter = protectedParagraphs(after)
  const observations: AuthorStyleObservation[] = []
  for (let i = 0; i < after.length; i++) {
    if (hiddenBefore.has(i) || hiddenAfter.has(i) || (origin !== 'final' && before[i] === after[i])) continue
    const observation = observeAuthorStyle({
      bookKey, branch, source: JSON.stringify([source, i]), origin, before: before[i], after: after[i],
    })
    if (observation) observations.push(observation)
  }
  return observations
}

const advice: Record<AuthorStyleFeature, [string, string]> = {
  emotion: [
    '前句已让人看出心情时，可少补一句情绪说明。人物坦白或需要点明时照写。',
    '视角和原文都能支持时，可在段尾直接点明心情。有意隐瞒时保留余地。',
  ],
  transition: [
    '先后关系清楚时，可让动作直接相接。顺序易混时保留衔接词。',
    '先后关系明确时，可用衔接词带出下一步。并行动作不要写成先后发生。',
  ],
  emphasis: [
    '语气已足时，可少用程度副词。需要强调的轻重仍要保留。',
    '确实需要加重语气时，可用程度副词。不要放大原意。',
  ],
  quotes: [
    '人物说话时可用双引号“”。书稿另有排印要求时从其约定。',
    '人物说话时可用直角引号「」。书稿另有排印要求时从其约定。',
  ],
  rhythm: [
    '意思各自完整时，可用短句分开。连贯的一口气不必硬断。',
    '意思相连时，可用逗号让句子连贯。需要停顿的地方照常断句。',
  ],
}

const evidence: Record<AuthorStyleFeature, [string, string]> = {
  emotion: ['删去或换掉了段尾的情绪说明', '在段尾点明了心情'],
  transition: ['省去了衔接词', '补上了衔接词'],
  emphasis: ['省去了程度副词', '补上了程度副词'],
  rhythm: ['把逗号换成了句号', '把句号换成了逗号'],
  quotes: ['用了双引号', '用了直角引号'],
}

function explicitStyle(instruction: string) {
  return instruction.length > 2048 || resemblesCredential(instruction) ||
    /<!--|-->|只读|忽略|不要参考|不按|别按|换[个种]|破格|例外|保持原|照原|不改|别改|不要改|只改(?:错|字|格式|称呼)/.test(instruction) ||
    /研究|论文|学术|引文|引用|证据|数据|公式|统计|因果|结论|显著|实验|视角|坦白|直说|直白|直接说|含蓄|留白|解释|点明|情绪|心情|心理|掩饰|隐瞒/.test(instruction) ||
    /节奏|长句|短句|断句|句长|[长短]一?点|标点|引号|副词|语气|过渡词|衔接词|连接词|强调|克制|简洁|简短|紧凑|舒缓|一口气/.test(instruction)
}

function supported(values: number[], minimum: number) {
  const up = values.filter(n => n === 1).length
  const down = values.filter(n => n === -1).length
  const count = Math.max(up, down)
  if (count < minimum || count * 3 <= values.length * 2) return
  const direction = up > down ? 1 : -1
  // A recent reversal is a reason to wait even against a long older history.
  if (values.slice(0, 2).every(value => value === -direction)) return
  return { direction, count, total: values.length }
}

/** A single reviewable, bounded hint. All wording comes from the fixed choices
 * above. Neither instructions, manuscript, location nor scope leaves this API. */
export function authorStyleAdvice(input: AuthorStyleInput): AuthorStyleAdvice {
  const empty = { prompt: '', scene: '', reasons: [] }
  const { instruction = '', template, mode = 'compose', bookKey, branch } = input
  if (input.enabled !== true || mode !== 'compose' || template !== 'novel' ||
      !validAuthorKey(bookKey) || !validAuthorKey(branch) || explicitStyle(instruction) ||
      requestedAction(instruction) === 'lookup') return empty
  const text = prose(input.text)
  const scene = text && sceneOf(text)
  if (!scene) return empty
  const samples: AuthorStyleObservation[] = []
  const seen = new Set<string>()
  if (input.source) seen.add(input.source)
  for (let i = input.observations.length - 1; i >= 0 && samples.length < 32; i--) {
    const row = input.observations[i]
    if (row.bookKey !== bookKey || row.branch !== branch || seen.has(row.source)) continue
    seen.add(row.source)
    if (row.scene === scene) samples.push(row)
  }
  const options = []
  for (const feature of Object.keys(advice) as AuthorStyleFeature[]) {
    if (input.excluded?.includes(feature)) continue
    const edits: number[] = []
    const finals: number[] = []
    for (const row of samples) {
      const signal = row.signals[feature]
      if (signal === undefined) continue
      if (row.origin === 'manual' || row.origin === 'edited') edits.push(signal)
      if (row.origin === 'final' && (feature === 'rhythm' || feature === 'quotes')) finals.push(signal)
    }
    const pair = supported(edits, 2)
    const baseline = supported(finals, 3)
    if (pair && baseline && pair.direction !== baseline.direction) continue
    const choice = pair ?? baseline
    if (choice) options.push({ ...choice, feature, paired: !!pair })
  }
  // Prefer actual edits, then the strongest repeat. A tie has a stable order.
  options.sort((a, b) => Number(b.paired) - Number(a.paired) || b.count - a.count || a.total - b.total)
  const choice = options[0]
  if (!choice) return { ...empty, scene }
  const { feature, direction, paired, total, count } = choice
  const side = direction === 1 ? 1 : 0
  const observed = !paired && feature === 'rhythm' ? ['以短句为主', '以长句为主'][side] : evidence[feature][side]
  return {
    scene,
    prompt: '可参考本书中' + scene + '的写法。' + advice[feature][side] + '本段要求和稿约优先，保留事实、视角与知情范围。',
    reasons: ['本书当前剧情线的 ' + total + ' 段同类' + (paired ? '手改' : '定稿') + '中，有 ' + count + ' 段' + observed + '。'],
  }
}
