// Explicitly opt in. The only permitted data is the generated example below.
// Do not accept paths, freeform prompts, credentials or user-supplied input.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { inspectImportSource } from '../../packages/core/src/importInspector'
import { migrateExistingBook } from '../../packages/core/src/projectMigration'
import { storyBranch } from '../../packages/core/src/git'
import { BackgroundQueue } from '../../packages/vscode-ext/src/backgroundQueue'
import { planBootstrap, modelFingerprint, runBootstrap } from '../../packages/vscode-ext/src/importBootstrap'
import { listDrafts } from '../../packages/vscode-ext/src/importDrafts'
import { requestSubscriptionCandidate, subscriptionClient } from '../../packages/vscode-ext/src/subscription'

assert.deepEqual(process.argv.slice(2), ['--send-example'], '需明确选择发送内置示例')
assert(subscriptionClient(), '本机没有 Antigravity 订阅客户端')
const phrase = '林渡是青石镇的摆渡人。夜里，他撑船渡江，河灯照海。'
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-v5-subscription-'))
const queue = new BackgroundQueue({ allowed: () => true, changed() {} })
try {
  const sourcePath = path.join(tmp, '旧章.md')
  fs.writeFileSync(sourcePath, '---\nid: ch-001\n---\n' + phrase + '\n<!-- @note: 测试私注 -->', { flag: 'wx' })
  const { root } = migrateExistingBook({
    sourcePath, previewId: inspectImportSource(sourcePath).id, title: '河灯', shelf: path.join(tmp, '书柜'), initializeHistory: false,
    choices: { onlyProse: false, skeleton: true, bgExtractWorld: true, bgAuditLoreDrift: false, followHabits: false, overrides: [] },
  })
  const branch = storyBranch(root)
  assert(branch)
  const plan = await planBootstrap(root, 'extract', 2400)
  assert.equal(plan.batches.length, 1)
  const lines = plan.batches[0].split('\n')
  assert(lines.length === 3 && lines[0].startsWith('仅根据正文粗提') && lines[1] === '〔正文第 1 章〕' && lines[2] === phrase)
  const before = fs.readFileSync(sourcePath)
  let calls = 0
  let transport = '未发出'
  const result = await runBootstrap(queue, {
    root, branch, plan, signal: new AbortController().signal, ready: () => true, progress() {},
    approved: { route: 'subscription', destination: modelFingerprint(undefined), mode: 'extract', digest: plan.digest, budget: 2400 },
    async send(text, signal, allowed) {
      assert(text === plan.batches[0] && ++calls === 1 && allowed())
      const value = await requestSubscriptionCandidate(text, signal, allowed, 'import')
      transport = value.errorCategory ?? (value.text ? '已收件' : '空响应')
      return value
    },
  })
  const drafts = listDrafts(root, branch)
  assert(fs.readFileSync(sourcePath).equals(before))
  assert(fs.readFileSync(path.join(root, 'chapters', 'vol-01', 'ch-0001.md')).equals(before))
  assert.deepEqual(fs.readdirSync(path.join(root, 'world')), ['角色小卡.md'])
  const character = drafts.some(c => c.kind === 'character' && c.name === '林渡' && c.body.includes('摆渡'))
  console.log(JSON.stringify({ synthetic:true, calls, transport, ...result, character, manuscriptUnchanged:true, noAdoption:true }))
  assert(calls === 1 && result.ok && character && drafts.length === result.count)
} finally {
  queue.dispose()
  if (path.dirname(tmp) === os.tmpdir() && /^nc-v5-subscription-[\da-z]{6}$/i.test(path.basename(tmp)))
    fs.rmSync(tmp, { recursive: true, force: true })
}
