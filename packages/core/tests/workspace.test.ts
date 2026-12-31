import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import {
  createParallelBranch,
  chapterScope,
  checkRevisionTask,
  createRevisionTask,
  readCachedBaseline,
  linkedTask,
  migrateLegacyDraft,
  writeRecoveryDraft,
  lintChapter,
  listBranches,
  listChapterSnapshots,
  loadWorkspaceChapters,
  loadWorkspaceEntries,
  readFileAtBranch,
  readSnapshotContent,
  saveChapterSnapshot,
  switchParallelBranch,
  toPosixRelativePath,
  updateEntityFileState,
} from '../src/index'

const tempDirs: string[] = []

function makeTempWorkspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novelcraft-core-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // Ignore Windows transient file lock cleanup
    }
  }
})

describe('真实磁盘工作区、实盘 JSON/CSV 读取与 Git 隐形快照/平行分支', () => {
  test('自动解析工作区 JSON 与 CSV 实验结果并检测论文正文数值漂移', () => {
    const root = makeTempWorkspace()
    fs.mkdirSync(path.join(root, 'results'), { recursive: true })
    fs.mkdirSync(path.join(root, 'entities', 'data'), { recursive: true })
    fs.mkdirSync(path.join(root, 'chapters'), { recursive: true })

    fs.writeFileSync(
      path.join(root, 'results', 'perovskite_300k.json'),
      JSON.stringify({ metrics: { bandgap_ev: 1.38 } }),
      'utf8',
    )
    fs.writeFileSync(
      path.join(root, 'results', 'xrd_peaks.csv'),
      'phase,angle_deg,intensity\nalpha,14.12,980\nbeta,28.44,410\n',
      'utf8',
    )
    fs.writeFileSync(
      path.join(root, 'entities', 'data', 'xrd-alpha.md'),
      [
        '---',
        'id: xrd-alpha',
        'name: α相主峰角',
        'type: data',
        'dataFile: results/xrd_peaks.csv',
        'dataKey: alpha.angle_deg',
        'unit: °',
        '---',
        '钙钛矿 α 相 (110) 主衍射峰。',
      ].join('\n'),
      'utf8',
    )
    fs.writeFileSync(
      path.join(root, 'chapters', 'sec-01.md'),
      [
        '---',
        'id: sec-01',
        'title: 物相表征',
        '---',
        'XRD 主衍射峰位于 [14.25 °][xrd-ref]，表明晶格发生收缩。',
        '',
        '[xrd-ref]: results/xrd_peaks.csv#xrd-alpha',
      ].join('\n'),
      'utf8',
    )

    const entries = loadWorkspaceEntries(root)
    const chapters = loadWorkspaceChapters(root)
    const xrdEntry = entries.find((e) => e.id === 'xrd-alpha')!
    expect(xrdEntry.dataBindings?.[0].liveValue).toBe(14.12)

    const diags = lintChapter(chapters[0], entries)
    const drift = diags.find((d) => d.kind === 'drift')!
    expect(drift).toBeDefined()
    expect(drift.replacement).toBe('14.12 °')

    const updated = updateEntityFileState(root, 'xrd-alpha', { status: 'verified' }, '复核 300K XRD 峰值')
    expect(updated.ok).toBe(true)
    expect(fs.readFileSync(path.join(root, 'entities', 'data', 'xrd-alpha.md'), 'utf8')).toContain(
      'status: "verified"',
    )
  })

  test('Git 隐形快照不污染分支列表，平行分支支持带未提交改动安全切换与跨分支读取', () => {
    const root = makeTempWorkspace()
    execFileSync('git', ['init', '-b', 'main'], { cwd: root, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 'author@example.com'], { cwd: root, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.name', 'Author'], { cwd: root, stdio: 'ignore' })

    const chDir = path.join(root, 'chapters', 'vol-01')
    fs.mkdirSync(chDir, { recursive: true })
    const chPath = path.join(chDir, 'ch-001.md')
    fs.writeFileSync(chPath, '---\nid: ch-001\ntitle: 断桥\n---\n主线第一版。', 'utf8')

    // 即使尚未 commit，隐形快照依然可以写入 .git/objects 并完整读回
    const snap = saveChapterSnapshot(root, 'ch-001', '---\nid: ch-001\n---\n改前隐形备份。', 'pre-ai')
    expect(snap.ref.startsWith('refs/novel/pre-ai/')).toBe(true)
    expect(readSnapshotContent(root, snap.ref)).toContain('改前隐形备份。')
    expect(listChapterSnapshots(root, 'ch-001').length).toBe(1)

    // 初次提交后创建平行分支
    execFileSync('git', ['add', '.'], { cwd: root, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: root, stdio: 'ignore' })

    const created = createParallelBranch(root, 'heihua', '支线 · 林风黑化线', '断桥破戒')
    expect(created.ok).toBe(true)

    // 隐形快照绝不出现在正常分支列表中
    const branches = listBranches(root)
    expect(branches.map((b) => b.name)).toEqual(['main', 'story/heihua'])
    expect(branches.find((b) => b.name === 'story/heihua')?.displayName).toBe('支线 · 林风黑化线')

    // 在主线留有未提交改动时直接切换到支线（自动暂存保护）
    fs.writeFileSync(chPath, '---\nid: ch-001\ntitle: 断桥\n---\n主线未提交草稿。', 'utf8')
    expect(switchParallelBranch(root, 'story/heihua').ok).toBe(true)
    fs.writeFileSync(chPath, '---\nid: ch-001\ntitle: 断桥\n---\n黑化线正文：拔剑破戒。', 'utf8')
    execFileSync('git', ['add', '.'], { cwd: root, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'heihua'], { cwd: root, stdio: 'ignore' })

    // 切回主线：未提交草稿自动恢复，同时能跨分支内存读取黑化线版本（兼容 Windows 路径斜杠转换）
    expect(switchParallelBranch(root, 'main').ok).toBe(true)
    expect(fs.readFileSync(chPath, 'utf8')).toContain('主线未提交草稿。')
    expect(toPosixRelativePath(root, chPath)).toBe('chapters/vol-01/ch-001.md')
    expect(readFileAtBranch(root, 'story/heihua', chPath)).toContain('黑化线正文：拔剑破戒。')
  }, 20_000) // Several dozen real Git processes on Windows, including stash and checkout.
})
test('嵌套书稿绝不能动上级仓库的快照和剧情线', () => {
  const parent = makeTempWorkspace()
  execFileSync('git', ['init', '-b', 'main'], { cwd: parent, stdio: 'ignore' })
  const book = path.join(parent, '作品')
  fs.mkdirSync(book)
  const snapshot = saveChapterSnapshot(book, '正文', '断桥。', 'pre-ai')
  expect(snapshot.ref.startsWith('file:')).toBe(true)
  expect(readSnapshotContent(book, snapshot.ref)).toBe('断桥。')
  expect(createParallelBranch(book, 'other', '支线').ok).toBe(false)
  expect(switchParallelBranch(book, 'main').ok).toBe(false)
  expect(execFileSync('git', ['for-each-ref', 'refs/novel'], { cwd: parent, encoding: 'utf8' })).toBe('')
})

test('不同卷和剧情线独立保留基线与工单，旧口令和变动后的原稿不能通过核对', () => {
  const root = makeTempWorkspace()
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'ignore' })
  git('init', '-b', 'main')
  const filename = 'chapters/第一卷 风雪/001.md'
  const other = 'chapters/第二卷/001.md'
  const original = '原文。\r\n<!-- @note: 批注 -->'
  for (const rel of [filename, other]) {
    const full = path.join(root, rel)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, original)
  }
  git('add', 'chapters')
  git('-c','user.name=墨枢','-c','user.email=novelcraft@localhost','commit','-m','初稿')
  const scope = chapterScope(root, filename)
  const otherScope = chapterScope(root, other)
  saveChapterSnapshot(root, '001', original, 'pre-ai', undefined, scope)
  saveChapterSnapshot(root, '001', '另一卷', 'pre-ai', undefined, otherScope)
  expect(readCachedBaseline(root, '001', scope)).toBe(original)
  expect(readCachedBaseline(root, '001', otherScope)).toBe('另一卷')
  const first = createRevisionTask(root, scope, original, '第一份')
  expect(checkRevisionTask(root, first.id, filename).ok).toBe(true)
  expect(checkRevisionTask(root, first.id, other).ok).toBe(false)
  expect(first.command).toContain(first.taskPath)
  expect(first.command).not.toContain('active-task.md')
  const second = createRevisionTask(root, scope, original, '第二份')
  expect(fs.readFileSync(path.join(root, first.taskPath), 'utf8')).toContain('第一份')
  expect(checkRevisionTask(root, first.id, filename).ok).toBe(false)
  expect(checkRevisionTask(root, second.id, filename).ok).toBe(true)
  fs.writeFileSync(path.join(root, filename), '外部改稿')
  expect(checkRevisionTask(root, second.id, filename).ok).toBe(false)
  git('checkout','-b','story/alternate')
  const alternate = chapterScope(root, filename)
  expect(alternate.branch).toBe('story/alternate')
  expect(linkedTask(root, alternate)).toBeUndefined()
  expect(readCachedBaseline(root, '001', alternate)).toBeNull()
  const alt = createRevisionTask(root, alternate, '外部改稿', '支线改稿')
  expect(checkRevisionTask(root, alt.id, filename).ok).toBe(true)
  git('checkout','main')
  expect(checkRevisionTask(root, alt.id, filename).ok).toBe(false)
  expect(linkedTask(root, scope)).toBe(second.id)
})

test('旧恢复稿只迁移到路径相符的主线，新缓存不被覆盖', () => {
  const root = makeTempWorkspace()
  const sourcePath = 'chapters/卷一/001.md'
  const scope = { sourcePath, branch: 'main' }
  const draft = {
    chapterId: '001', savedAt: '2026-12-20', baseText: '旧', draftText: '恢复',
    paragraphs: ['恢复'], sourcePath, title: '初雪', beat: '', eol: '\n' as const,
  }
  writeRecoveryDraft(root, draft)
  expect(migrateLegacyDraft(root, '001', { ...scope, branch: 'story/alt' })).toBeNull()
  expect(migrateLegacyDraft(root, '001', { ...scope, sourcePath: 'chapters/卷二/001.md' })).toBeNull()
  expect(migrateLegacyDraft(root, '001', scope)?.draftText).toBe('恢复')
  expect(migrateLegacyDraft(root, '001', scope)).toBeNull()
})

test('工单只接受实际章目，扁平目录可核稿，资料和过期原稿不可通过', () => {
  const root = makeTempWorkspace()
  fs.writeFileSync(path.join(root,'book.yaml'), 'title: 样稿')
  fs.mkdirSync(path.join(root,'chapters'))
  for (const file of ['12.md','13.markdown','README.md','AGENTS.md','.secret.md']) {
    const full = path.join(root,file)
    fs.writeFileSync(full,'原稿')
    const task = createRevisionTask(root,chapterScope(root,file),'原稿','核对')
    expect(checkRevisionTask(root, task.id, file).ok).toBe(['12.md','13.markdown'].includes(file))
    fs.writeFileSync(full,'已更新')
    expect(checkRevisionTask(root, task.id, file).ok).toBe(false)
  }
  fs.writeFileSync(path.join(root,'chapters','01.markdown'),'新卷')
  expect(loadWorkspaceChapters(root).map(c=>c.sourcePath)).toEqual(['chapters/01.markdown'])
  const old = createRevisionTask(root,chapterScope(root,'12.md'),'已更新','核对')
  expect(checkRevisionTask(root,old.id,'12.md').ok).toBe(false)
})
