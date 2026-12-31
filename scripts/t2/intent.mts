/** 离线规格样例。输出决策与脱敏统计，不提供联网、写书、读取设置或执行模型命令的能力。 */
export type Scope = Readonly<{ book: string; branch: string; chapter: string; storyTime: number }>
export type Action = '编辑' | '试写撤回' | '查阅' | '拒绝' | '组词' | '滚动'
export type Event = Readonly<{
  scope: Scope
  kind: Action
  at: number
  // 即便本地事件含有原文，投影也只返回允许的动作类别。
  rawText?: string
}>
export type Source = Readonly<{
  id: string; scope: Scope; approved: boolean; roleVisible: boolean; text: string
}>
export type Permission = Readonly<{
  scope: Scope
  route: '本地' | '订阅' | '自配'
  manualAllowed: boolean
  historyAllowed: boolean
  backgroundAllowed: boolean
  remaining: number
}>
function eq(a: Scope, b: Scope) {
  return a.book === b.book && a.branch === b.branch && a.chapter === b.chapter && a.storyTime === b.storyTime
}
function authorized(p: Permission, s: Scope) {
  return eq(p.scope, s) && !!s.book && !!s.branch && !!s.chapter && Number.isFinite(s.storyTime)
    && p.route !== '本地' && p.manualAllowed === true
}
export function eligible(p: Permission, scope: Scope, input: {
  manual: boolean; composing: boolean; pauseMs: number; ignored: number
  newEdit: boolean; inFlight: boolean; intervalMs: number; worstCost: number
}): boolean {
  if (!authorized(p, scope) || input.composing || input.inFlight
    || !Number.isFinite(input.worstCost) || input.worstCost <= 0
    || !Number.isFinite(p.remaining) || input.worstCost > p.remaining) return false
  if (input.manual) return true
  // 仅实验中的候选阈值。不能单凭停顿、打开文件或缓存状态发起请求。
  return p.route === '自配' && p.backgroundAllowed === true && p.historyAllowed === true
    && input.newEdit && input.ignored < 3 && input.pauseMs >= 3000 && input.intervalMs >= 20000
}

export function project(p: Permission, s: Scope, events: readonly Event[], sources: readonly Source[], now: number) {
  if (!authorized(p, s)) return { history: [], materials: [] }
  const history = p.historyAllowed ? events
    .filter(e => eq(e.scope, s) && e.at <= now && now - e.at <= 600_000
      && ['编辑', '试写撤回', '查阅', '拒绝'].includes(e.kind))
    .sort((a, b) => a.at - b.at)
    .slice(-15).map(e => e.kind) : []
  const materials = sources.filter(r => r.approved && r.roleVisible && r.scope.book === s.book
    && r.scope.branch === s.branch && Number.isFinite(r.scope.storyTime)
    && r.scope.storyTime <= s.storyTime).map(r => ({ id: r.id, text: r.text }))
  return { history, materials }
}

// 只处理精确记录的一次插入及其撤回。不给删除推断动机，不靠峰值长度猜位置。
export function withdrawn(before: string, peak: string, after: string, offset: number) {
  const added = peak.length - before.length
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > before.length || added <= 0
    || after !== before || peak.slice(0, offset) !== before.slice(0, offset)
    || peak.slice(offset + added) !== before.slice(offset)) return undefined
  return peak.slice(offset, offset + added)
}

export function uniqueQuote(text: string, quote: string) {
  const pos = text.indexOf(quote)
  return quote.trim().length > 0 && pos >= 0 && text.indexOf(quote, pos + 1) === -1
}

export function repeatsExplicitExclusion(proposal: string, exclusions: readonly string[]) {
  // 本轮作者明确指定的排除项。只检测字面重复，不声称发现改述。
  const plain = (s: string) => s.normalize('NFC').replace(/[\p{P}\s]/gu, '')
  const target = plain(proposal)
  return exclusions.some(s => plain(s).length > 0 && target.includes(plain(s)))
}
