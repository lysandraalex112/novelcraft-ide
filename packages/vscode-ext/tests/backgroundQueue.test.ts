import { afterEach, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  buildModelPreview, chapterFromText, createManagedRevisionTask, linkedTask, listRevisionTaskRecords,
  quietSuggestion, readRevisionTaskRecord, recordRevisionTaskResult, taskStatusLabel, storyBranch,
  type ModelCandidateResult, type RevisionTaskRecord,
} from '../../core/src/index'
import { BackgroundQueue, type BackgroundJob } from '../src/backgroundQueue'
import { subscriptionArgs, subscriptionEnv, SubscriptionTurn, readSubscriptionResult } from '../src/subscription'

const dirs: string[] = []
const queues: BackgroundQueue[] = []
const wait = (ms = 10) => new Promise(resolve => setTimeout(resolve, ms))
async function until(predicate: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return
    await wait()
  }
  throw new Error('队列未在时限内到达预期状态')
}
afterEach(() => {
  for (const q of queues.splice(0)) q.dispose()
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function temp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), '墨枢 静默-'))
  dirs.push(d)
  return d
}
function fixture(timeoutMs = 1000) {
  const root = temp()
  const sourcePath = 'chapters/春江.md'
  const file = path.join(root, ...sourcePath.split('/'))
  const originalRaw = '---\r\nid: ch-001\r\ntitle:    春江\r\n---\r\n灯火照海。\r\n\r\n后文未改。<!-- @note:这里不发 -->\r\n'
  fs.mkdirSync(path.dirname(file))
  fs.writeFileSync(file, originalRaw)
  const ch = chapterFromText(originalRaw, 'ch-001', '\n', sourcePath)
  const state = { allowed: true, ready: true, calls: 0, changes: 0 }
  const host = { allowed: () => state.allowed, changed: () => { state.changes++ }, timeoutMs }
  const queue = new BackgroundQueue(host)
  queues.push(queue)
  const job = (instruction = '把海改成水'): BackgroundJob => ({
    root, branch: storyBranch(root)!, route: 'subscription',
    draft: {
      sourcePath, chapterId: ch.id, chapterTitle: ch.title, originalRaw, baseParagraphs: ch.paragraphs,
      line: 0, fromOffset: 2, toOffset: 4, selectionText: '照海', instruction,
      markdown: buildModelPreview(instruction, '照海', ''),
    },
    ready: () => state.ready,
    async execute() { state.calls++; return { text: '照水' } },
  })
  const send = (input = job()) => {
    const result = queue.submit(input)
    if (!result.ok) throw new Error(result.message)
    return result.task
  }
  const read = (task: RevisionTaskRecord) => readRevisionTaskRecord(root, task.id)!
  return { queue, job, send, read, file, root, originalRaw, sourcePath, state, host }
}
function hold() {
  let finish!: (result: ModelCandidateResult) => void
  const wait = new Promise<ModelCandidateResult>(resolve => { finish = resolve })
  return { wait, finish }
}

test('订阅与自配只能收本次回执，后台先建独立单，不动活动任务或原稿', async () => {
  const { root, job, send, queue, state, read, file, originalRaw, sourcePath } = fixture()
  const first = createManagedRevisionTask(root, job().draft)
  const active = path.join(root, '.novel/tasks/active-task.md')
  const previous = fs.readFileSync(active, 'utf8')
  const task = send()
  expect(read(task).status).toBe('generated')
  expect(state.calls).toBe(0)
  expect(queue.submit(job()).ok).toBe(false)
  expect(taskStatusLabel(queue.describe(read(task)))).toBe('排队中')
  expect(read(task).command).toBe('')
  expect(linkedTask(root, { sourcePath, branch: storyBranch(root)! })).toBe(first.record.id)
  await until(() => queue.size === 0)
  expect(state.calls).toBe(1)
  const result = read(task)
  expect(result.status).toBe('pending_review')
  expect(result.resultRaw).toBe(originalRaw.replace('照海', '照水'))
  expect(result.receiptSource).toBe('background')
  expect(fs.readFileSync(active, 'utf8')).toBe(previous)
  expect(fs.readFileSync(file, 'utf8')).toBe(originalRaw)
  for (const receiptSource of ['mcp','manual-import','simulated','custom','background'] as const) {
    expect(recordRevisionTaskResult(root, { taskId: task.id, resultParagraphs: result.baseParagraphs, receiptSource }).ok).toBe(false)
  }
  expect(queue.withdraw(root, task.id, '')).toBe(false)
  expect(queue.withdraw(root, task.id, result.receiptVersion!)).toBe(true)
  expect(read(task).status).toBe('withdrawn')
  expect(fs.readFileSync(active, 'utf8')).toBe(previous)
  expect(state.changes).toBeGreaterThanOrEqual(4)
})

test('串行有界、延迟回执、取消和重启分离。磁盘状态不产生执行权', async () => {
  const { send, read, queue, state, job, root, host } = fixture()
  const blocked = hold()
  let signal: AbortSignal | undefined
  const running = send({ ...job(), execute: async s => { signal = s; return blocked.wait } })
  const queued = send(job('第二单'))
  const third = send(job('第三单'))
  const fourth = send(job('第四单'))
  expect(queue.submit(job('第五单')).ok).toBe(false)
  await until(() => Boolean(signal))
  const newWindow = new BackgroundQueue(host)
  queues.push(newWindow)
  expect(taskStatusLabel(newWindow.describe({ ...read(running), inProcess: true }))).toBe('待核实')
  expect(newWindow.size).toBe(0)
  expect(queue.describe(read(running)).inProcess).toBe(true)
  expect(read(queued).status).toBe('generated')
  expect(queue.withdraw(root, queued.id, '')).toBe(true)
  expect(queue.withdraw(root, running.id, '')).toBe(true)
  expect(signal?.aborted).toBe(true)
  await until(() => queue.size === 0)
  blocked.finish({ text: '迟到' })
  await wait()
  expect(read(running).status).toBe('withdrawn')
  expect(read(queued).status).toBe('withdrawn')
  expect(read(queued).resultRaw).toBeUndefined()
  expect(read(third).status).toBe('pending_review')
  expect(read(fourth).status).toBe('pending_review')
  expect(state.calls).toBe(2)
})

test('停用自配不撤订阅。切书、切线、发送前编辑都不产生可用回执', async () => {
  const { job, queue, send, state, read, root } = fixture()
  const custom = send({ ...job(), route: 'custom' })
  const subscription = send()
  queue.revoke('custom')
  await until(() => queue.size === 0)
  expect(read(custom).status).toBe('failed')
  expect(read(subscription).status).toBe('pending_review')
  const pending = send(job('编辑期间'))
  state.ready = false
  await until(() => queue.size === 0)
  expect(read(pending).status).toBe('failed')
  expect(state.calls).toBe(1)
  state.ready = true
  const switched = send({ ...job('切书期间'), execute: async () => { state.allowed = false; return { text: '迟到' } } })
  await until(() => queue.size === 0)
  expect(read(switched).status).toBe('failed')
  state.allowed = true
  const branch = send({ ...job('切线期间'), execute: async () => {
    fs.mkdirSync(path.join(root, '.git'))
    fs.writeFileSync(path.join(root, '.git/HEAD'), 'ref: refs/heads/other\n')
    return { text: '不应收录' }
  } })
  await until(() => queue.size === 0)
  expect(read(branch).status).toBe('failed')
  expect(read(branch).resultRaw).toBeUndefined()
})

test('超时、服务端异常与多段一律隔离，作者后续输入不被回执写回覆盖', async () => {
  const { job, queue, send, read, file, originalRaw } = fixture(30)
  const timeout = send({ ...job('超时'), execute: () => new Promise(() => {}) })
  const bad = send({ ...job('异常'), execute: async () => { throw new Error('不要记录此信息') } })
  const multi = send({ ...job('多行'), execute: async () => ({ text: '分成\n两段' }) })
  await until(() => queue.size === 0)
  expect(read(timeout).errorMessage).toContain('超时')
  expect(read(bad).status).toBe('failed')
  expect(JSON.stringify(read(bad))).not.toContain('不要记录此信息')
  expect(read(multi).status).toBe('failed')
  const fresh = originalRaw.replace('后文未改', '作者续写')
  const changed = send({ ...job('手改后'), execute: async () => {
    fs.writeFileSync(file, fresh)
    return { text: '照水' }
  } })
  await until(() => queue.size === 0)
  expect(read(changed).status).toBe('pending_review')
  expect(fs.readFileSync(file, 'utf8')).toBe(fresh)
})

test('磁盘单据、链接与恶意选区不能成为发送凭据', async () => {
  const { job, queue, send, state, root, read } = fixture()
  const injected = job()
  injected.draft.selectionText = '不存在'
  expect(queue.submit(injected).ok).toBe(false)
  const note = job()
  const from = note.draft.baseParagraphs[1].indexOf('这里不发')
  Object.assign(note.draft, { line: 1, fromOffset: from, toOffset: from + 4, selectionText: '这里不发' })
  expect(queue.submit(note).ok).toBe(false)
  const task = send()
  fs.writeFileSync(path.join(root, '.novel/tasks/records', task.id, 'task.md'), '替换')
  await until(() => queue.size === 0)
  expect(state.calls).toBe(0)
  expect(taskStatusLabel(queue.describe(read(task)))).toBe('待核实')
  const second = send(job('第二次'))
  const meta = path.join(root, '.novel/tasks/records', second.id, 'meta.json')
  fs.writeFileSync(meta, JSON.stringify({ ...JSON.parse(fs.readFileSync(meta, 'utf8')), line: 1, inProcess: true }))
  await until(() => queue.size === 0)
  expect(state.calls).toBe(0)
  expect(read(second).inProcess).toBeUndefined()
  const other = fixture()
  const outside = temp()
  fs.symlinkSync(outside, path.join(other.root, '.novel'), 'junction')
  expect(other.queue.submit(other.job()).ok).toBe(false)
  expect(fs.readdirSync(outside)).toHaveLength(0)
})

test('本地校对不将未动段视为新编辑，跳过数据、私注、代码、标记与多段', () => {
  const prose = '　　他说...先等等--'
  expect(quietSuggestion(['旧稿'], [prose])).toEqual({
    line: 0, fromOffset: 2, toOffset: prose.length, selectionText: prose.trim(), replacement: '他说……先等等——',
  })
  expect(quietSuggestion([prose], ['新段。', prose])).toBeUndefined()
  expect(quietSuggestion(['1','2'], ['甲...', '乙--'])).toBeUndefined()
  for (const text of ['温度 25 ℃...', '甲--乙 $v$', '引文 [@a]...', '甲...<!-- @note:秘密 -->',
    '甲---乙', '甲 \x60值\x60...', '甲...\\(', '甲...(译)', '甲...1', '甲...**', '    甲...']) {
    expect(quietSuggestion(['旧'], [text])).toBeUndefined()
  }
  for (const open of ['<!-- @note:秘密', '<!-- 未结束', '$$', '\x60\x60\x60js', '\\[']) {
    expect(quietSuggestion([open, '旧'], [open, prose])).toBeUndefined()
  }
})

test('本书本线最多三份未处理的静默校对', async () => {
  const { job, queue, root } = fixture()
  for (let i = 0; i < 4; i++) {
    expect(queue.submit({ ...job('本机 ' + i), route: 'local' }).ok).toBe(i < 3)
    await until(() => queue.size === 0)
  }
  expect(listRevisionTaskRecords(root)).toHaveLength(3)
})

test('订阅传输先核实严格模式再发一次。子进程不继承接口令牌，拒绝工具与多轮回包', () => {
  expect(subscriptionEnv({ PATH: 'normal', DEEPSEEK_API_KEY: 'hidden', HTTPS_PROXY: 'hidden', TOKEN: 'hidden' })).toEqual({ PATH: 'normal' })
  const args = subscriptionArgs()
  expect(args).not.toContain('--dangerously-skip-permissions')
  for (const target of ['read_file', 'write_file', 'command', 'mcp', 'read_url', 'execute_url', 'unsandboxed']) {
    expect(args.join(' ')).toContain(target + '(*)')
  }
  let sends = 0
  const turn = new SubscriptionTurn(() => { sends++ })
  expect(turn.accept({ event: 'init', init: { permission_mode: 'auto' } })).toBe(false)
  expect(sends).toBe(0)
  const strict = { event: 'init', init: { permission_mode: 'strict' } }
  expect(turn.accept(strict)).toBe(true)
  expect(turn.accept(strict)).toBe(false)
  expect(sends).toBe(1)
  expect(turn.accept({ event: 'step_update', step_update: { step_type: 'tool_call' } })).toBe(false)
  const out = { status: 'SUCCESS', num_turns: 1, structured_output: { replacement: '候选' } }
  expect(readSubscriptionResult(out)?.text).toBe('候选')
  expect(readSubscriptionResult({ ...out, num_turns: 2 })).toBeUndefined()
  expect(readSubscriptionResult({ ...out, status: 'CANCELLED' })).toBeUndefined()
  expect(readSubscriptionResult({ ...out, structured_output: { replacement: '甲\n乙' } })).toBeUndefined()
})
