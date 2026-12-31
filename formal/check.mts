/**
 * 只取合成输入。用已安装的本地 Lake 重新构建，核对公开定理的依赖，
 * 再将同一组动作交给 Lean 和 core 的 beginReading。
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chapterFromText } from '../packages/core/src/codec'
import { beginReading, planSafeReadingUndo, readingUndoRecord } from '../packages/core/src/reading'
import type { RevisionTaskRecord } from '../packages/core/src/types'

const root = path.dirname(fileURLToPath(import.meta.url))
const lake = process.argv[2] ? path.resolve(process.argv[2]) : 'lake'

function invoke(args: string[], input?: string): string {
  const r = spawnSync(lake, args, { cwd: root, input, encoding: 'utf8', windowsHide: true })
  if (r.error) throw Error('请提供本机 Lean 4.24.0 工具链中的 lake 路径。')
  if (r.status !== 0) throw Error(r.stderr + r.stdout)
  return r.stdout.replaceAll('\r', '')
}

assert.match(invoke(['--version']), /Lean version 4\.24\.0\b/, '需要 Lean 4.24.0')
invoke(['build'])
const dir = path.join(root, 'NovelCraft')
const names = readdirSync(dir).filter(file => file.endsWith('.lean')).flatMap(file => {
  const src = readFileSync(path.join(dir, file), 'utf8')
  return Array.from(src.matchAll(/^theorem\s+(\w+)/gm), m => 'NovelCraft.' + m[1])
})
assert.ok(names.length > 0, '未发现公开定理')
const results = invoke(['env', 'lean', '-DwarningAsError=true', '--stdin'], [
  'import NovelCraft',
  ...names.map(n => '#print axioms ' + n),
  '#eval (do for (k,v) in NovelCraft.Example.casesForCore do IO.println (k ++ "=" ++ reprStr v) : IO Unit)',
].join('\n') + '\n').trim().split('\n')
const dependencies = new Set<string>()
for (const name of names) {
  const line = results.find(l => l.startsWith("'" + name + "' "))
  assert.ok(line, '未获得定理依赖 ' + name)
  if (line.endsWith('does not depend on any axioms')) continue
  const deps = line.match(/depends on axioms: \[([^\]]+)\]$/)
  assert.ok(deps, '无法识别定理依赖 ' + line)
  for (const dep of deps[1].split(', ')) {
    assert.ok(dep === 'propext' || dep === 'Quot.sound', '出现额外依赖 ' + dep)
    dependencies.add(dep)
  }
}

const original = '灯灭了。灯灭了。'
const typed = original + '雾起。'
const candidate = '灯又亮了。'
const sourcePath = 'chapters/19.md'
const chapter = (text: string) => chapterFromText(text, '19', '\n', sourcePath)
type Book = Parameters<typeof beginReading>[0]
function book(text: string): Book {
  const task: RevisionTaskRecord = {
    id: 'task', title: '灯', chapterId: '19', chapterTitle: '灯', branch: 'main',
    sourcePath, channel: 'host', line: 0, fromOffset: 4, toOffset: 8, selectionText: '灯灭了。',
    status: 'pending_review', receiptVersion: 'r1', createdAt: '', updatedAt: '', taskPath: '',
    command: '', instruction: '只改第二句', materials: { selection: {}, markdown: '灯' },
    baseParagraphs: [text], resultParagraphs: [text.slice(0, 4) + candidate + text.slice(8)],
  }
  return { chapters: [chapter(text)], tasks: [task], branch: 'main', version: () => 1 }
}

function projection(key: string): number[] {
  const base = book(key === 'reviewAgain' ? typed : original)
  const reading = beginReading(base, { action: 'find', query: '', taskId: 'task', receipt: 'r1' }, 'session')
  assert.equal(reading.result.status, 'ready', key + ' 未打开预览')
  const live: Book = { ...base, tasks: structuredClone(base.tasks) }
  const task = live.tasks[0]
  switch (key) {
    case 'apply':
    case 'reviewAgain':
    case 'undo':
    case 'undoConflict':
    case 'replay': break
    case 'branch': live.branch = 'side'; break
    case 'range': task.fromOffset = 0; task.toOffset = 4; break
    case 'materials': task.materials = undefined; break
    case 'version': live.version = () => 2; break
    case 'receipt': task.receiptVersion = 'r2'; break
    case 'payload': task.resultParagraphs = ['灯灭了。灯碎了。']; break
    case 'withdraw': task.status = 'withdrawn'; break
    case 'typing': live.chapters = [chapter(typed)]; break
    default: throw Error('未匹配对照轨迹 ' + key)
  }
  const action = { action: 'apply' as const, session: 'session', index: 0, replacement: candidate }
  const proposal = reading.prepare(live, action)
  if (key === 'replay') assert.equal(reading.prepare(live, action), undefined, '同一会话重复生成编辑')
  if (!proposal) return []
  assert.equal(proposal.source, sourcePath, '错误章节')
  assert.equal(proposal.insert, candidate, '错误候选')
  let edit = proposal
  if (key === 'undo' || key === 'undoConflict') {
    assert.ok(reading.result.status === 'ready')
    const inverse = readingUndoRecord(proposal, reading.result.passages[0])
    const current = key === 'undo' ? proposal.after : '灯灭了。灯碎了。'
    const plan = planSafeReadingUndo(chapter(current + '\r\n\r\n雾起。'), inverse)
    if (!plan.ok) return []
    assert.equal(plan.edit.source, sourcePath, '撤销目标不符')
    assert.equal(plan.edit.insert, '灯灭了。', '撤销内容不符')
    edit = plan.edit
  }
  return [edit.start, edit.end, ...Array.from({ length: edit.after.length }, (_, i) => edit.after.charCodeAt(i))]
}

const cases = results.filter(s => /^\w+=\[/.test(s))
assert.equal(cases.length, 13, '跨实现轨迹数量变化，请同步核对')
for (const row of cases) {
  const [key, result] = row.split('=')
  const lean: unknown = JSON.parse(result)
  assert.deepEqual(projection(key), lean, key + ' 的编辑范围或正文不一致')
}
console.log(names.length + ' 项公开定理通过，内核依赖仅含 ' + [...dependencies].sort().join('、'))
console.log(cases.length + ' 条轨迹与本地对读及撤销逻辑一致，已比对编辑请求、范围和完整正文。')
