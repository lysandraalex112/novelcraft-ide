/**
 * T2 的单章内存模型。调用方提供当前文稿和已授权范围，候选只能提出替换内容。
 * 它不访问宿主，不解析 Markdown，不代替真实的版本检查、保存或恢复。
 */
export type Target = Readonly<{
  book: string
  branch: string
  document: string
  revision: number
  text: string
}>
export type Evidence = Readonly<{ field: string; version: number; quote: string }>
export type Selection = Readonly<{ start: number; end: number; quote: string }>
export type Suggestion = Readonly<{
  id: string
  version: number
  replacement: string
}>
export type Outcome = '待核对' | '已应用' | '结果未知' | '未写入' | '已取消'

const present = (value: string) => value.trim().length > 0
function matches(doc: Target, selection: Selection): boolean {
  const { start, end, quote } = selection
  return Number.isSafeInteger(start) && Number.isSafeInteger(end)
    && start >= 0 && end > start && end <= doc.text.length
    && doc.text.slice(start, end) === quote
    && !/[\r\n]/u.test(quote)
}
function versionKey(doc: Target, range: Selection, item: Suggestion, refs: readonly Evidence[]): string {
  return JSON.stringify([
    doc.book, doc.branch, doc.document, doc.revision, doc.text,
    range.start, range.end, range.quote, item.id, item.version, item.replacement,
    refs.map(({ field, version, quote }) => [field, version, quote]),
  ])
}

// 只在这次操作的内存中保存确认内容。真实宿主使用版本与内容摘要，不能把这段字符串写进日志。
type Decision = Readonly<{ operation: string; version: string }>
export function confirm(operation: string, doc: Target, range: Selection, item: Suggestion, refs: readonly Evidence[]): Decision {
  if (!present(operation) || ![doc.book, doc.branch, doc.document, item.id].every(present)
    || !matches(doc, range) || !present(item.replacement) || /[\r\n]/u.test(item.replacement) || item.replacement === range.quote
    || refs.some(r => !present(r.field) || !present(r.quote))) {
    throw new Error('请重新核对原句、范围或依据')
  }
  return Object.freeze({ operation, version: versionKey(doc, range, item, refs) })
}

export class MemoryReview {
  readonly results = new Map<string, Outcome>()
  readonly messages = new Set<string>()
  readonly choices = new Map<string, '保留原稿' | '暂存建议' | '保留悬念'>()
  current?: string
  receive(id: string) {
    if (this.results.has(id)) return
    this.messages.add(id)
  }
  view(id: string) {
    if (this.messages.has(id)) this.current = id
  }
  back() {
    this.current = undefined
  }
  cancel(operation: string) {
    if (this.results.has(operation)) return
    this.messages.delete(operation)
    this.results.set(operation, '已取消')
  }

  // 返回一个新的内存版本，绝不就地替换。结果未知时，即使重放相同决定也必须先对账。
  apply(decision: Decision, doc: Target, range: Selection, item: Suggestion, refs: readonly Evidence[],
    mode: '可写' | '只读' | '写后失联' = '可写'): { doc: Target; status: Outcome } {
    const op = decision.operation
    const prev = this.results.get(op)
    if (prev) return { doc, status: prev }
    if (!this.messages.has(op) || this.current !== op || this.choices.get(op) === '保留原稿'
      || this.choices.get(op) === '保留悬念' || !matches(doc, range)
      || versionKey(doc, range, item, refs) !== decision.version) {
      return { doc, status: '待核对' }
    }
    if (mode === '只读') return { doc, status: '未写入' }
    const text = doc.text.slice(0, range.start) + item.replacement + doc.text.slice(range.end)
    const status = mode === '写后失联' ? '结果未知' : '已应用'
    this.results.set(op, status)
    this.messages.delete(op)
    this.current = undefined
    return { doc: { ...doc, text, revision: doc.revision + 1 }, status }
  }
}

export function fieldScopedReviewNeeded(
  before: Readonly<Record<string, number>>,
  after: Readonly<Record<string, number>>,
  dependsOn: readonly string[],
  hasFieldVersions: boolean,
): { recheck: boolean; reason: string } {
  if (!hasFieldVersions) {
    return { recheck: true, reason: '仅有整文件版本，保守复核全部依赖项' }
  }
  const changed = dependsOn.filter((k) => before[k] !== after[k])
  if (changed.length > 0) {
    return { recheck: true, reason: `依赖字段已变更：${changed.join('、')}` }
  }
  return { recheck: false, reason: '所依赖字段版本未变' }
}

export function externalChangeReport(hasBaselineSnapshot: boolean): {
  mode: 'notice_only' | 'diff_preview'
  reapplyOldDecision: false
} {
  return { mode: hasBaselineSnapshot ? 'diff_preview' : 'notice_only', reapplyOldDecision: false }
}

export function localUndoSafe(
  currentText: string,
  original: string,
  applied: string,
): { ok: true; text: string } | { ok: false; text: string } {
  const first = currentText.indexOf(applied)
  if (first < 0 || currentText.indexOf(applied, first + 1) >= 0) {
    return { ok: false, text: currentText }
  }
  return {
    ok: true,
    text: currentText.slice(0, first) + original + currentText.slice(first + applied.length),
  }
}

export function dispatchDuringIme<T>(
  composing: boolean,
  imeState: T,
  onBackgroundEvent: () => void,
): { state: T; backgroundApplied: boolean } {
  if (composing) {
    return { state: imeState, backgroundApplied: false }
  }
  onBackgroundEvent()
  return { state: imeState, backgroundApplied: true }
}

export function pointerReleaseAllowed(
  pressedCandidateVersion: number,
  currentCandidateVersion: number,
  detail: number,
  isRepeatKey: boolean,
): boolean {
  if (detail > 1 || isRepeatKey) return false
  return pressedCandidateVersion === currentCandidateVersion
}
