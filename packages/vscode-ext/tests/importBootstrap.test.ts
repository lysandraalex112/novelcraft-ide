import { afterEach, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { inspectImportSource } from '../../core/src/importInspector'
import { stageExistingBook } from '../../core/src/projectMigration'
import { loadWorkspaceEntries } from '../../core/src/workspace'
import { storyBranch } from '../../core/src/git'
import { estimateTokens } from '../../core/src/context'
import { BackgroundQueue } from '../src/backgroundQueue'
import { initialProfile } from '../src/authorStorage'
import { issueBootstrap, modelFingerprint, planBootstrap, runBootstrap, takeBootstrap, type ApprovedBootstrap } from '../src/importBootstrap'
import { changeDraft, listDrafts, parseDrafts, saveDrafts } from '../src/importDrafts'

const dirs: string[] = []
const queue = () => new BackgroundQueue({ allowed: () => true, changed() {}, timeoutMs: 1500 })
const card = { name: '林渡', kind: 'character' as const, body: '雨里撑着旧竹伞。' }
const response = JSON.stringify({ cards: [card] })

async function book() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), '桥 设定-'))
  dirs.push(home)
  const sourcePath = path.join(home, '散稿')
  fs.mkdirSync(sourcePath)
  for (let i = 1; i <= 5; i++) {
    fs.writeFileSync(path.join(sourcePath, i + '.md'),
      '---\nid: old-' + i + '\nprivate: 头部不参与\n---\n' + '段落' + i + '。\n' +
      '松声簌簌，林渡只听见沙沙的响声。'.repeat(42) + '\n<!-- @note: 藏在私注里\n下一行也不发送 -->\r\n')
  }
  fs.writeFileSync(path.join(sourcePath, '设定.md'), '## 林渡\n旧伞是青色的。\n<!-- @note: 不发卡片批注 -->\n## 江州\n江南。')
  fs.writeFileSync(path.join(sourcePath, '大纲.md'), '再逢旧友。')
  const previewId = inspectImportSource(sourcePath).id
  const staged = stageExistingBook({ sourcePath, previewId, title: '江州', shelf: path.join(home, '书柜'),
    initializeHistory: false, choices: { onlyProse: false, skeleton: true, overrides: [], bgExtractWorld: true,
      bgAuditLoreDrift: false, followHabits: false } })
  const plan = await planBootstrap(staged.stage, 'extract', 2400)
  const approved: ApprovedBootstrap = {
    mode: 'extract', route: 'subscription', budget: 2400, digest: plan.digest, destination: modelFingerprint(undefined),
  }
  const commit = () => staged.commit().root
  return { home, staged, commit, plan, approved }
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

test('拆批覆盖全部公开正文，不读私注、文件头和绝对路径，审核仅对照旧设定、大纲与末三章', async () => {
  const { home, staged, plan } = await book()
  expect(plan.batches.length).toBeGreaterThan(1)
  expect(plan.batches.every(p => estimateTokens(p) <= 2400)).toBe(true)
  const messages = plan.batches.join('')
  for (const hidden of ['私注', '下一行', '头部不参与', home, '旧伞是青色', '再逢旧友']) expect(messages).not.toContain(hidden)
  for (const i of [1, 2, 3, 4, 5]) expect(messages).toContain('段落' + i)
  const audit = await planBootstrap(staged.stage, 'audit', 4800)
  const compared = audit.batches.join('')
  for (const hidden of ['不发卡片批注', '私注', '头部不参与', '段落1', '段落2']) expect(compared).not.toContain(hidden)
  for (const expected of ['旧伞是青色', '再逢旧友', '段落3', '段落4', '段落5']) expect(compared).toContain(expected)
  staged.discard()
  expect(fs.existsSync(staged.target)).toBe(false)
  expect(fs.existsSync(staged.stage)).toBe(false)
  expect(() => staged.commit()).toThrow()
})

test('一次性交接不含密钥与正文，绑定本书、剧情线、档案和通道，误用、重放或本机策略均不放行', async () => {
  const { home, approved } = await book()
  const p = initialProfile()
  p.defaults.tokenBudget = 2400
  const issue = () => issueBootstrap(home, 'key', 'main', p.revision, approved)
  const name = issue()
  const saved = fs.readFileSync(path.join(home, name), 'utf8')
  for (const hidden of ['林渡', 'key', '雨里', home]) expect(saved).not.toContain(hidden)
  expect(takeBootstrap(home, name, 'key', 'main', p)).toEqual(approved)
  expect(takeBootstrap(home, name, 'key', 'main', p)).toBeUndefined()
  expect(takeBootstrap(home, issue(), 'wrong', 'main', p)).toBeUndefined()
  expect(takeBootstrap(home, issue(), 'key', 'beta', p)).toBeUndefined()
  expect(takeBootstrap(home, issue(), 'key', 'main', { ...p, revision: 'a'.repeat(32) })).toBeUndefined()
  p.defaults.ticketPolicy = 'localOnly'
  expect(takeBootstrap(home, issue(), 'key', 'main', p)).toBeUndefined()
})

test('开写后只使用已确认的固定批次，人工卡与别名优先，草稿可以编辑、采纳和丢弃', async () => {
  const { commit, plan, approved } = await book()
  const root = commit()
  const branch = storyBranch(root)!
  const chapter = path.join(root, 'chapters', 'vol-01', 'ch-0001.md')
  const manual = path.join(root, 'world', '我的卡.md')
  const changed = fs.readFileSync(chapter, 'utf8') + '\r\n当场续写。'
  const calls: string[] = []
  const result = await runBootstrap(queue(), {
    root, branch, approved, plan, signal: new AbortController().signal, ready: () => true,
    async send(prompt) {
      calls.push(prompt)
      fs.writeFileSync(chapter, changed)
      fs.writeFileSync(manual, '---\nname: 青雨\naliases: [小雨]\ntype: character\n---\n作者亲写。')
      return { text: response }
    }, progress() {},
  })
  expect(result).toEqual({ done: plan.batches.length, count: 1, ok: true })
  expect(calls.join('')).not.toContain('当场续写')
  expect(fs.readFileSync(chapter, 'utf8')).toBe(changed)
  const drafts = () => listDrafts(root, branch)
  const before = drafts()[0]
  expect(drafts()).toHaveLength(1)
  expect(listDrafts(root, branch + '-other')).toHaveLength(0)
  expect(() => changeDraft(root, before, 'adopt')).toThrow(/同名/)
  changeDraft(root, before, 'edit', { name: '小雨', body: card.body })
  expect(() => changeDraft(root, drafts()[0], 'adopt')).toThrow(/同名/)
  expect(() => changeDraft(root, before, 'discard')).toThrow(/变化/)
  changeDraft(root, drafts()[0], 'edit', { name: '沈小月', body: '新人物。' })
  const official = () => loadWorkspaceEntries(root).map(e => e.name)
  expect(official()).not.toContain('沈小月')
  changeDraft(root, drafts()[0], 'adopt')
  expect(official()).toContain('沈小月')
  expect(drafts()).toHaveLength(0)
  expect(fs.readFileSync(manual, 'utf8')).toContain('作者亲写')
  saveDrafts(root, branch, [{ kind: 'audit', name: '年龄', body: '待核对。' }])
  expect(() => changeDraft(root, drafts()[0], 'adopt')).toThrow()
  changeDraft(root, drafts()[0], 'discard')
  expect(drafts()).toHaveLength(0)
})

test('落座前原件发生变化不发送，队列撤销中止在途请求并拒绝迟到结果', async () => {
  const { commit, plan, approved } = await book()
  const root = commit()
  const branch = storyBranch(root)!
  fs.appendFileSync(path.join(root, 'chapters/vol-01/ch-0001.md'), '未经授权的新增。')
  const modified = await planBootstrap(root, 'extract', 2400)
  let sent = 0
  const q = queue()
  const run = (payload: typeof plan) => runBootstrap(q, {
    root, branch, plan: payload, approved, signal: new AbortController().signal, ready: () => true,
    async send(_, signal) {
      sent++
      q.revoke('subscription')
      expect(signal.aborted).toBe(true)
      return { text: response }
    }, progress() {},
  })
  expect((await run(modified)).ok).toBe(false)
  expect(sent).toBe(0)
  expect((await run(plan)).ok).toBe(false)
  expect(sent).toBe(1)
  expect(listDrafts(root, branch)).toEqual([])
  expect((await runBootstrap(q, {
    root, branch, plan, approved, signal: new AbortController().signal, ready: () => false,
    async send() { sent++; return { text: response } }, progress() {},
  })).ok).toBe(false)
  expect(sent).toBe(1)
})

test('模型返回材料不能指定落盘路径、夹带密钥或混入别的操作', () => {
  expect(parseDrafts(response, 'extract')).toEqual([card])
  expect(parseDrafts(response, 'audit')).toBeUndefined()
  for (const bad of [{ path: 'world/test.md' }, { name: '../a' }, { body: 'sk-' + 'a'.repeat(32) },
    { body: '[操作](command:run)' }, { body: '样例\n---' }, { kind: 'source' }]) {
    expect(parseDrafts(JSON.stringify({ cards: [{ ...card, ...bad }] }), 'extract')).toBeUndefined()
  }
})

test('长章逐批带章号，完整保留汉字、代理对和换行，准备阶段支持停止', async () => {
  const { staged } = await book()
  const raw = '潮起𠮷野。'.repeat(1500) + '\r\n风落🍂。'.repeat(300)
  const chapter = path.join(staged.stage, 'chapters/vol-01/ch-0001.md')
  fs.writeFileSync(chapter, raw)
  const stop = new AbortController()
  const preparing = planBootstrap(staged.stage, 'extract', 2400, stop.signal)
  stop.abort()
  await expect(preparing).rejects.toThrow()
  const plan = await planBootstrap(staged.stage, 'extract', 2400)
  const first = plan.batches.filter(s => s.includes('〔正文第 1 章〕'))
  expect(first.length).toBeGreaterThan(2)
  const parts = first.map(s => s.split('〔正文第 1 章〕\n')[1].split('\n\n〔正文第 ')[0])
  expect(parts.join('')).toBe(raw)
  expect(parts.every(p => /^[^\uDC00-\uDFFF]/u.test(p) && !p.endsWith('\r'))).toBe(true)
  expect(plan.batches.every(p => estimateTokens(p) <= 2400 && /〔正文第 \d+ 章〕/.test(p))).toBe(true)
  const audit = await planBootstrap(staged.stage, 'audit', 2400)
  expect(audit.batches.every(p => p.includes('〔材料 ') && p.includes('〔正文第 ') && estimateTokens(p) <= 2400)).toBe(true)
  staged.discard()
})

test('多批返回同一张草稿时尊重刚刚做出的丢弃决定', async () => {
  const { commit, plan, approved } = await book()
  const root = commit()
  const branch = storyBranch(root)!
  const result = await runBootstrap(queue(), {
    root, branch, plan, approved, signal: new AbortController().signal, ready: () => true,
    async send() { return { text: response } },
    progress(done) {
      if (done === 1) changeDraft(root, listDrafts(root, branch)[0], 'discard')
    },
  })
  expect(result).toEqual({ done: plan.batches.length, count: 1, ok: true })
  expect(listDrafts(root, branch)).toEqual([])
})
