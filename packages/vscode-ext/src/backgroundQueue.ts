import fs from 'node:fs'
import path from 'node:path'
import {
  applyImportedTaskResult, BACKGROUND_LABELS, chapterFromText, createManagedRevisionTask,
  isWorkspaceChapter, listRevisionTaskRecords, prepareBackgroundStorage, readPublishedTicket,
  readRevisionTaskRecord, recordRevisionTaskResult, resemblesCredential, revisionTicketDigest, selectionTouchesNote,
  storyBranch, taskStorageSafe, updateRevisionTaskStatus, usageNote, withdrawRevisionTask,
  type BackgroundRoute, type ModelCandidateResult, type RevisionTaskRecord,
} from '../../core/src/index'

type Draft = Omit<Parameters<typeof createManagedRevisionTask>[1], 'background' | 'isolated' | 'title'>
export type BackgroundJob = {
  root: string
  branch: string
  route: BackgroundRoute
  manual?: boolean
  draft: Draft
  // These capabilities stay in this process. Never hydrate a job from a record.
  ready(): boolean
  execute(signal: AbortSignal, ready: () => boolean): Promise<ModelCandidateResult>
}
type ReadOnlyJob = Pick<BackgroundJob, 'root' | 'branch' | 'route' | 'execute' | 'ready'> & { signal: AbortSignal }
type PendingRead = { job: ReadOnlyJob; controller: AbortController; finish(result: ModelCandidateResult): void }

type Handle = {
  job: BackgroundJob
  task: RevisionTaskRecord
  controller: AbortController
  digest: string
}
type Outcome = { ok: true; task: RevisionTaskRecord } | { ok: false; message: string }

const active = (status: string) => status === 'generated' || status === 'submitted'
const blocked = (message: string): Outcome => ({ ok: false, message })
const moved = '书稿、剧情线、材料或授权有变，已停止处理。'
const uncertain = '可能已占用额度，请先核对，系统不会自动重发。'

function sameRequest(t: RevisionTaskRecord, job: BackgroundJob) {
  const d = job.draft
  return t.background === job.route && t.branch === job.branch &&
    t.sourcePath === d.sourcePath && t.line === d.line && t.fromOffset === d.fromOffset &&
    t.toOffset === d.toOffset && t.selectionText === d.selectionText && t.ticketDigest === revisionTicketDigest(d.markdown)
}
function fingerprint(t: RevisionTaskRecord) {
  const { status, updatedAt, inProcess, ...frozen } = t
  return revisionTicketDigest(JSON.stringify(frozen))
}
function validSource(job: BackgroundJob) {
  const { draft: d, root, branch } = job
  if (!branch || storyBranch(root) !== branch || !isWorkspaceChapter(root, d.sourcePath) ||
      !d.selectionText.trim() || !d.instruction.trim() || !d.markdown.trim() ||
      /[\n\r]/.test(d.selectionText) || d.selectionText.length > 20000 || d.markdown.length > 64000 ||
      resemblesCredential(d.originalRaw) || resemblesCredential(d.markdown) || resemblesCredential(JSON.stringify(d.materials ?? {})) ||
      !Number.isSafeInteger(d.fromOffset) || d.fromOffset < 0 || !Number.isSafeInteger(d.toOffset)) return false
  const ch = chapterFromText(d.originalRaw, d.chapterId, '\n', d.sourcePath)
  const text = ch.paragraphs[d.line]
  return text !== undefined && d.toOffset <= text.length && text.slice(d.fromOffset, d.toOffset) === d.selectionText &&
    JSON.stringify(ch.paragraphs) === JSON.stringify(d.baseParagraphs) &&
    !selectionTouchesNote(ch.paragraphs, d.line, d.fromOffset, d.toOffset)
}
function failure(result: ModelCandidateResult) {
  switch (result.errorCategory) {
    case 'http_error': return '接口未接受请求，请核对配置与额度。'
    case 'network_error': return '暂时无法连接助手。'
    case 'truncated': return '返回内容不完整，已丢弃。'
    case 'unauthorized': return '权限或客户端不可用。'
    default: return '未收到可核实的单段候选。'
  }
}

export class BackgroundQueue {
  private handles = new Map<string, Handle>()
  private reads = new Set<PendingRead>()
  private running = false
  private closed = false
  constructor(private host: {
    allowed(root: string, branch: string, route: BackgroundRoute, manual?: boolean): boolean
    changed(root: string): void
    timeoutMs?: number
  }) {}

  get size() { return this.handles.size }
  count(root: string, branch: string) {
    return [...this.handles.values()].filter(({ job }) => job.root === root && job.branch === branch).length
  }
  describe(task: RevisionTaskRecord): RevisionTaskRecord {
    if (!task.background) return task
    const handle = this.handles.get(task.id)
    return { ...task, inProcess: !!handle && !handle.controller.signal.aborted && handle.digest === fingerprint(task) }
  }
  private changed(root: string) {
    try { this.host.changed(root) } catch { /* A disposed editor cannot invalidate a durable task. */ }
  }
  submit(input: BackgroundJob): Outcome {
    if (this.closed || this.handles.size >= 4) return blocked('后台队列已满，请稍后再试。')
    try {
      const job = { ...input, draft: structuredClone(input.draft) }
      const { root, branch, route, draft } = job
      if (!this.host.allowed(root, branch, route, job.manual) || !validSource(job) || !job.ready()) {
        return blocked('请检查原稿、所选材料及权限。只处理不含密钥和私注的单段选文。')
      }
      const tasks = listRevisionTaskRecords(root)
      if (tasks.some(t => sameRequest(t, job) && (active(t.status) || t.status === 'pending_review' ||
          (route === 'local' && !job.manual && t.baseRaw === draft.originalRaw)))) {
        return blocked('已有同一范围的工单，请先查看或撤回。')
      }
      if (route === 'local' && tasks.filter(t => t.branch === branch && t.background === 'local' &&
          (active(t.status) || t.status === 'pending_review')).length >= 3) return blocked('本书还有三份本机校对未处理。')
      if (!prepareBackgroundStorage(root)) return blocked('本书的本地工单目录不可用，请检查目录和忽略规则。')
      const { record: task } = createManagedRevisionTask(root, {
        ...draft, background: route, title: BACKGROUND_LABELS[route] + ' · ' + draft.chapterTitle + ' 第 ' + (draft.line + 1) + ' 段',
      })
      const digest = fingerprint({ ...task, baseRaw: draft.originalRaw })
      const handle = { job, task, digest, controller: new AbortController() }
      this.handles.set(task.id, handle)
      this.changed(root)
      if (!this.running) void this.drain()
      return { ok: true, task }
    } catch {
      return blocked('未能写入独立工单，没有外发。请检查本书的存储位置。')
    }
  }

  private current(h: Handle, status?: 'generated' | 'submitted') {
    const { root } = h.job
    const t = readRevisionTaskRecord(root, h.task.id)
    if (!t || (status ? t.status !== status : !active(t.status)) || t.branch !== h.job.branch ||
        fingerprint(t) !== h.digest || readPublishedTicket(root, t.id, t.ticketDigest) !== h.job.draft.markdown) return
    return t
  }
  private permitted(h: Handle) {
    const { root, branch, route } = h.job
    return !this.closed && this.handles.get(h.task.id) === h && !h.controller.signal.aborted &&
      storyBranch(root) === branch && this.host.allowed(root, branch, route, h.job.manual)
  }
  private fail(h: Handle, reason: string) {
    const { root, route } = h.job
    try {
      const task = this.current(h)
      if (task) updateRevisionTaskStatus(root, task.id, 'failed', {
        errorMessage: reason + (route !== 'local' && task.status === 'submitted' ? uncertain : ''),
      })
    } catch { /* Missing storage leaves an unconfirmed record, never a retry. */ }
  }
  // A read-only batch shares the serial dispatcher and revocation boundary, but never
  // pretends to be a paragraph replacement. Interactive tickets get the next slot.
  runReadOnly(job: ReadOnlyJob): Promise<ModelCandidateResult> {
    if (this.closed || job.signal.aborted || this.reads.size >= 2 || job.route === 'local') {
      return Promise.resolve({ errorCategory: 'aborted' })
    }
    return new Promise(resolve => {
      const controller = new AbortController()
      const cancel = () => { controller.abort(); pending.finish({ errorCategory: 'aborted' }) }
      const pending: PendingRead = {
        job, controller,
        finish: result => {
          job.signal.removeEventListener('abort', cancel)
          this.reads.delete(pending)
          resolve(result)
        },
      }
      this.reads.add(pending)
      job.signal.addEventListener('abort', cancel, { once: true })
      if (!this.running) void this.drain()
    })
  }
  private async processRead({ job, controller, finish }: PendingRead) {
    const { signal } = controller
    const ready = () => {
      try {
        return !this.closed && !signal.aborted && !job.signal.aborted && storyBranch(job.root) === job.branch &&
          this.host.allowed(job.root, job.branch, job.route) && job.ready()
      } catch { return false }
    }
    if (!ready()) { finish({ errorCategory: 'unauthorized' }); return }
    const timer = setTimeout(() => controller.abort(), this.host.timeoutMs ?? 120_000)
    const watch = setInterval(() => { if (!ready()) controller.abort() }, 750)
    try {
      const abort = new Promise<undefined>(resolve => signal.addEventListener('abort', () => resolve(undefined), { once: true }))
      const result = await Promise.race([job.execute(signal, ready), abort])
      finish(result && ready() ? result : { errorCategory: 'aborted' })
    } catch { finish({ errorCategory: 'network_error' }) }
    finally { clearTimeout(timer); clearInterval(watch) }
  }

  private async drain() {
    this.running = true
    // Let the webview receive the durable enqueue acknowledgement before dispatch.
    await new Promise(resolve => setTimeout(resolve, 0))
    while (!this.closed && (this.handles.size || this.reads.size)) {
      const next = this.handles.values().next().value
      if (!next) {
        const batch = this.reads.values().next().value
        if (batch) await this.processRead(batch)
        continue
      }
      try { await this.process(next) } catch { this.fail(next, '未能完成本次处理。') }
      finally {
        this.handles.delete(next.task.id)
        this.changed(next.job.root)
      }
    }
    this.running = false
  }
  private async process(h: Handle) {
    const { job, task, controller } = h
    const { signal } = controller
    const { root, route } = job
    if (!this.permitted(h) || !this.current(h, 'generated') || !job.ready()) { this.fail(h, moved); return }
    if (!updateRevisionTaskStatus(root, task.id, 'submitted')) return
    this.changed(root)
    const started = Date.now()
    const ready = () => this.permitted(h) && !!this.current(h, 'submitted') && job.ready()
    let timedOut = false
    const limit = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, this.host.timeoutMs ?? (route === 'subscription' ? 90000 : 45000))
    const watch = setInterval(() => {
      try {
        if (!this.permitted(h) || !taskStorageSafe(root, task.id) ||
            fs.existsSync(path.join(root, '.novel', 'tasks', 'records', task.id, 'withdrawn'))) controller.abort()
      } catch { controller.abort() }
    }, 750)
    try {
      if (!ready()) { this.fail(h, moved); return }
      const interrupted = new Promise<undefined>(resolve => signal.addEventListener('abort', () => resolve(undefined), { once: true }))
      const result = await Promise.race([job.execute(signal, ready), interrupted])
      if (timedOut) { this.fail(h, '等待超时。'); return }
      if (!result || !ready()) { this.fail(h, moved); return }
      const text = result.text
      const note = route === 'local' ? '仅在本机检查中文排印，未发送给助手。' : usageNote(result.usage, Date.now() - started)
      if (result.errorCategory || !text?.trim() || text.length > 20000 ||
          /[\u0000-\u001f]/.test(text) || resemblesCredential(text)) { this.fail(h, failure(result)); return }
      if (text === task.selectionText) {
        updateRevisionTaskStatus(root, task.id, 'completed', { resultNote: '与原文相同，无需改动。' + note })
        return
      }
      const applied = applyImportedTaskResult(task.baseParagraphs, task, text)
      if (!applied.ok) { this.fail(h, '候选超出本次选区。'); return }
      const stored = recordRevisionTaskResult(root, {
        taskId: task.id, chapterPath: task.sourcePath, resultParagraphs: applied.paragraphs,
        receiptSource: 'background', resultNote: note,
      })
      if (!stored.ok) this.fail(h, '未能核对原稿或回执，本次候选未收录。')
    } finally {
      clearTimeout(limit)
      clearInterval(watch)
    }
  }

  withdraw(root: string, id: string, receipt: string) {
    try {
      const task = readRevisionTaskRecord(root, id)
      if (!task?.background || !withdrawRevisionTask(root, id, receipt)) return false
      const handle = this.handles.get(id)
      if (handle?.job.root === root) {
        handle.controller.abort()
        this.handles.delete(id)
      }
      this.changed(root)
      return true
    } catch { return false }
  }
  revoke(route?: BackgroundRoute) {
    for (const pending of this.reads) {
      if (route && pending.job.route !== route) continue
      pending.controller.abort()
      pending.finish({ errorCategory: 'aborted' })
    }
    for (const [id, h] of this.handles) {
      if (route && h.job.route !== route) continue
      this.fail(h, moved)
      h.controller.abort()
      this.handles.delete(id)
      this.changed(h.job.root)
    }
  }
  dispose() {
    this.closed = true
    this.revoke()
  }
}
