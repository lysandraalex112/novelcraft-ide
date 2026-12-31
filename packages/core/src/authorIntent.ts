import { resemblesCredential } from './authorPrivacy'

/** Opaque, host-resolved identifiers. A prediction is never a capability. */
export type AuthorScope = { bookKey: string; branch: string }
type Action = 'lookup' | 'revise' | 'continue'
export type AuthorOperation = AuthorScope & {
  action: Action | 'open' | 'edit' | 'dismiss'
  target: string
}
export type AuthorIntentInput = AuthorScope & {
  enabled: boolean
  authorized: boolean
  typing: boolean
  /** Current (or explicitly requested) location, resolved by the host. */
  target: string
  instruction?: string
  /** Oldest first. Only actual author operations, never past predictions. */
  operations?: readonly AuthorOperation[]
  /** Locations of live, readable issues. Historical locations alone cannot qualify. */
  concerns?: readonly string[]
}
export type AuthorIntent = { action: Action | 'quiet'; target: string; reason: string }

export function validAuthorKey(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && !/[\0\r\n]|<!--|-->/.test(value) && !resemblesCredential(value)
}

const commands = {
  lookup: /回查|查找|查证|查询|查阅|查一?下|查清|查(?=这|那|此|第|出处|原文|全书|前文|后文|本书|$)|搜[索寻]|检索|找出|对照|比对|核[对实查验]|复[核查]|校勘|校对|审阅|检查|通查|追溯|只看/,
  continue: /续写|接着写|继续写|往下写|接下去写|补写|再写/,
  revise: /改写|改稿|改动|改成|改为|重写|重排|重拟|润色|修[订改]|调整|扩写|缩写|精简|删[去减掉除]|换个写法|改一?下|只改|改(?=这|那|此|第|选中|一处|$)/,
}

// Quoted manuscript text cannot supply a command. Unknown requests take precedence
// over heuristics too: a supplied instruction never falls through to prediction.
export function requestedAction(instruction: string): Action | undefined {
  if (instruction.length > 2048 || /<!--|-->/.test(instruction) || resemblesCredential(instruction)) return
  const request = instruction.replace(/“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|《[^》]*》|"[^"]*"/g, '')
  if (/[“”‘’「」『』《》"]|打扰|不用管|先停|暂停|取消|保持安静|不用建议|没决定/.test(request)) return
  const readOnly = /只读|仅供查|只(?:需|要)?(?:查|核|检查|对照|看)|不(?:要|许|用|必)?(?:修改|改稿|改动|动|写入)(?:正文|原文|书稿)/.test(request)
  for (const part of request.split(/[，,。；;！？!?\n]|但是|而是/)) {
    let earliest = part.length
    let action: Action | undefined
    for (const kind of Object.keys(commands) as Action[]) {
      if (readOnly && kind !== 'lookup') continue
      const index = part.search(commands[kind])
      if (index < 0 || index >= earliest) continue
      const prefix = part.slice(0, index)
      if (/不要|不能|不用|不许|不必|不想|不再|不需|不准|别|勿|无[须需]|禁止|避免|为什么|是否|怎么|不$/.test(prefix)) continue
      earliest = index
      action = kind
    }
    if (action) return action
  }
}

export function predictAuthorIntent(input: AuthorIntentInput): AuthorIntent {
  const quiet = (reason: string): AuthorIntent => ({ action: 'quiet', target: '', reason })
  const { target, bookKey, branch, instruction } = input
  if (input.enabled !== true || input.authorized !== true || !validAuthorKey(bookKey) ||
      !validAuthorKey(branch) || !validAuthorKey(target)) return quiet('本次未启用或未获准使用此处。')
  if (input.typing !== false) return quiet('正在输入，暂不打扰。')
  if (instruction?.trim()) {
    const action = requestedAction(instruction)
    return action ? { action, target, reason: '按本次明确请求准备。' } : quiet('本次请求未明确下一步。')
  }

  // A book/branch switch ends the previous session even if it is switched back.
  const recent: AuthorOperation[] = []
  const dismissed = new Set<string>()
  for (const event of (input.operations ?? []).slice(-5).reverse()) {
    if (event.bookKey !== bookKey || event.branch !== branch || !validAuthorKey(event.target)) break
    if (event.action === 'dismiss') {
      if (!recent.length) return quiet('刚跳过建议，暂不打扰。')
      dismissed.add(event.target)
    } else recent.push(event)
  }
  const last = recent[0]
  if (!last || dismissed.has(target) || (last.action !== 'lookup' && last.target !== target)) {
    return quiet('当前位置没有可用的新线索。')
  }
  const pending = new Set((input.concerns ?? []).filter(id => validAuthorKey(id) && !dismissed.has(id)))
  const edited = recent.some(e => e.target === target && (e.action === 'edit' || e.action === 'revise'))
  const lookup = recent.find(e => e.action === 'lookup' && pending.has(e.target))
  if (lookup && (edited || (lookup === last && lookup.target === target))) {
    return { action: 'lookup', target: lookup.target, reason: '最近查过的段落还有一处待核。' }
  }
  if (edited && pending.size) {
    const opened = recent.find(e => e.action === 'open' && pending.has(e.target))
    if (opened) return { action: 'lookup', target: opened.target, reason: '刚改过此处，最近看过的段落仍有疑点。' }
    if (pending.size === 1) {
      return { action: 'lookup', target: [...pending][0], reason: '这次改动有一处关联原文可回查。' }
    }
  }
  if ((last.action === 'continue' || last.action === 'revise') &&
      recent[1]?.action === last.action && recent[1].target === target) {
    return { action: last.action, target, reason: '最近两次都在同一处做这件事。' }
  }
  return quiet('线索不足，暂不建议。')
}
