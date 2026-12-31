import { afterEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import {
  activeBookPointerPath,
  storyBranch, listBranches, createManagedRevisionTask, recordRevisionTaskResult, checkRevisionTask,
  canonicalBookKey,
  cloneBookDirectory,
  cycleBookAccentRegistryRecord,
  discoverBooksInDirectory,
  findBookRootFromFile,
  initializeStoryHistory,
  initNovelProject,
  inspectBookMetadata,
  isBookRootDir,
  normalizeBookRegistry,
  pruneMissingBookRegistryRecords,
  readActiveBookPointer,
  relocateBookRegistryRecord,
  removeBookRegistryRecord,
  resolveMcpBookRoot,
  togglePinBookRegistryRecord,
  updateBookLastChapter,
  upsertBookRegistryRecord,
  writeActiveBookPointer,
} from '../src'

const tempDirs: string[] = []

test('上级仓库切线后子书隔离主线工单与回执', () => {
  const parent = makeTempDir()
  const book = path.join(parent, '书柜', '子书')
  const sourcePath = 'chapters/01.md'
  fs.mkdirSync(path.join(book, 'chapters'), { recursive: true })
  fs.writeFileSync(path.join(book, sourcePath), '原稿')
  expect(initializeStoryHistory(parent, ['书柜/子书/' + sourcePath])).toBe(true)
  const { record } = createManagedRevisionTask(book, {
    sourcePath, chapterId: '01', chapterTitle: '开篇', originalRaw: '原稿',
    baseParagraphs: ['原稿'], line: 0, fromOffset: 0, toOffset: 2,
    selectionText: '原稿', instruction: '润色', markdown: '改稿',
  })
  const git = (...args: string[]) => execFileSync('git', args, { cwd: parent, windowsHide: true, stdio: 'pipe' })
  git('switch', '-c', 'story/支线')
  expect(storyBranch(book)).toBe('story/支线')
  expect(inspectBookMetadata(book).branch).toBe('story/支线')
  expect(listBranches(book)[0].name).toBe('story/支线')
  expect(checkRevisionTask(book, record.id, sourcePath).ok).toBe(false)
  const submit = () => recordRevisionTaskResult(book, {
    taskId: record.id, chapterPath: sourcePath, resultParagraphs: ['改稿'], receiptSource: 'mcp',
  })
  expect(submit().ok).toBe(false)
  git('switch', 'main')
  expect(submit().ok).toBe(true)
})

function makeTempDir(prefix = 'novelcraft-shelf-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
    } catch {}
  }
})

describe('0.9.0 多书切换、书架注册表、模板与 MCP 统一路由', () => {
  test('canonicalBookKey 在 Windows 下按小写规范化去重', () => {
    const a = canonicalBookKey('D:\\Writing\\青云问道')
    const b = canonicalBookKey('d:\\Writing\\青云问道\\')
    if (process.platform === 'win32') {
      expect(a).toBe(b)
    } else {
      expect(typeof a).toBe('string')
    }
  })

  test('isBookRootDir、discoverBooksInDirectory 与 findBookRootFromFile 边界防护', () => {
    const shelf = makeTempDir()
    const lonelyResults = path.join(shelf, 'code-project')
    fs.mkdirSync(path.join(lonelyResults, 'results'), { recursive: true })
    expect(isBookRootDir(lonelyResults)).toBe(false)

    const bookA = path.join(shelf, '青云问道')
    const bookB = path.join(shelf, 'group', '先验考据')
    fs.mkdirSync(path.join(bookA, 'chapters', 'vol-01'), { recursive: true })
    fs.mkdirSync(path.join(bookB, 'sources'), { recursive: true })
    // Nested subfolder inside bookA must not be reported as a separate book
    fs.mkdirSync(path.join(bookA, 'chapters', 'nested', 'entities'), { recursive: true })

    expect(isBookRootDir(bookA)).toBe(true)
    expect(isBookRootDir(bookB)).toBe(true)

    const found = discoverBooksInDirectory(shelf, 2)
    expect(found.map((d) => path.resolve(d))).toEqual([path.resolve(bookB), path.resolve(bookA)].sort((a, b) => path.basename(a).localeCompare(path.basename(b), 'zh-CN', { numeric: true })))

    const chFile = path.join(bookA, 'chapters', 'vol-01', 'ch-001.md')
    fs.writeFileSync(chFile, '正文', 'utf8')
    expect(path.resolve(findBookRootFromFile(chFile, [shelf])!)).toBe(path.resolve(bookA))

    const outside = makeTempDir('outside-')
    const outsideFile = path.join(outside, 'chapters', 'ch-001.md')
    fs.mkdirSync(path.dirname(outsideFile), { recursive: true })
    fs.writeFileSync(outsideFile, '越界', 'utf8')
    expect(findBookRootFromFile(outsideFile, [shelf])).toBeUndefined()
  })

  test('inspectBookMetadata 按 book.yaml > style_guide > 目录名识别书名、类型与共享父仓', () => {
    const parent = makeTempDir()
    initializeStoryHistory(parent, [])
    // Initialize parent repo with a dummy file
    fs.writeFileSync(path.join(parent, 'README.md'), '# root\n', 'utf8')
    const novel = path.join(parent, '书目录A')
    fs.mkdirSync(path.join(novel, 'book'), { recursive: true })
    fs.mkdirSync(path.join(novel, 'chapters'), { recursive: true })
    fs.writeFileSync(path.join(novel, 'book', 'style_guide.md'), '# 沧海遗珠\n\n规范。', 'utf8')
    fs.writeFileSync(path.join(novel, 'chapters', 'ch-001.md'), '---\nid: ch-001\ntitle: 初雪\n---\n雪落无声。', 'utf8')

    const metaFromGuide = inspectBookMetadata(novel, { includeDiskStats: true })
    expect(metaFromGuide.title).toBe('沧海遗珠')
    expect(metaFromGuide.kind).toBe('novel')
    expect(metaFromGuide.monogram).toBe('沧')
    expect(metaFromGuide.chapterCount).toBe(1)
    expect(metaFromGuide.wordCount).toBe(4)
    expect(metaFromGuide.hasOwnGit).toBe(false)
    expect(metaFromGuide.sharedParentGit).toBe(true)

    fs.writeFileSync(path.join(novel, 'book.yaml'), 'title: "先验与物化"\nkind: academic\nexample: true\n', 'utf8')
    const metaFromYaml = inspectBookMetadata(novel)
    expect(metaFromYaml.title).toBe('先验与物化')
    expect(metaFromYaml.kind).toBe('academic')
    expect(metaFromYaml.monogram).toBe('先')
    expect(metaFromYaml.isExample).toBe(true)
  })

  test('书架注册表支持置顶排序、上限淘汰保护、续写记忆与路径重定位', () => {
    let records = normalizeBookRegistry([
      { rootPath: 'D:\\Books\\B', title: '书B', kind: 'novel', pinned: false, lastOpenedAt: 10 },
      { rootPath: 'D:\\Books\\A', title: '书A', kind: 'academic', pinned: true, lastOpenedAt: 5 },
      null,
      { invalid: true },
    ])
    expect(records.map((r) => r.title)).toEqual(['书A', '书B'])

    records = upsertBookRegistryRecord(
      records,
      { rootPath: 'D:\\Books\\C', title: '书C', kind: 'novel', lastOpenedAt: 20 },
      1,
    )
    // Max 1 unpinned keeps pinned 书A + newest unpinned 书C
    expect(records.map((r) => r.title)).toEqual(['书A', '书C'])

    records = togglePinBookRegistryRecord(records, 'D:\\Books\\C')
    expect(records.find((r) => r.title === '书C')?.pinned).toBe(true)

    records = updateBookLastChapter(records, 'D:\\Books\\C', 'chapters/vol-01/ch-002.md', '寒毒暗涌', 50)
    expect(records.find((r) => r.title === '书C')?.lastChapterTitle).toBe('寒毒暗涌')

    records = relocateBookRegistryRecord(records, 'D:\\Books\\C', 'D:\\NewBooks\\C', { title: '书C新' })
    const moved = records.find((r) => r.title === '书C新')
    expect(moved?.pinned).toBe(true)
    expect(moved?.lastChapterPath).toBe('chapters/vol-01/ch-002.md')

    records = removeBookRegistryRecord(records, 'D:\\Books\\A')
    expect(records.map((r) => r.title)).toEqual(['书C新'])

    // 色标循环与批量清理失效记录
    const beforeAccent = records[0].accent ?? 'cobalt'
    records = cycleBookAccentRegistryRecord(records, 'D:\\NewBooks\\C')
    expect(records[0].accent).toBeDefined()
    expect(records[0].accent).not.toBe(beforeAccent)

    const existingDir = makeTempDir('exists-')
    records = upsertBookRegistryRecord(records, {
      rootPath: existingDir,
      title: '真实存在的书',
      kind: 'novel',
    })
    const pruned = pruneMissingBookRegistryRecords(records)
    expect(pruned.removedCount).toBe(1)
    expect(pruned.records.map((r) => r.title)).toEqual(['真实存在的书'])
  })

  test('initNovelProject 支持小说/学术/示例模板与 cloneBookDirectory 独立复制', () => {
    const academicDir = makeTempDir('acad-')
    const acadRes = initNovelProject(academicDir, '钙钛矿实验论文', { template: 'academic' })
    expect(acadRes.history).toBe(true)
    expect(fs.existsSync(path.join(academicDir, '.gitignore'))).toBe(true)
    expect(fs.existsSync(path.join(academicDir, 'book.yaml'))).toBe(true)
    expect(fs.existsSync(path.join(academicDir, 'sources', '核心原典.md'))).toBe(true)
    expect(fs.existsSync(path.join(academicDir, 'results', 'metrics.json'))).toBe(true)
    expect(inspectBookMetadata(academicDir).kind).toBe('academic')

    const exampleDir = makeTempDir('ex-')
    const exRes = initNovelProject(exampleDir, '青云试稿', { template: 'example' })
    expect(exRes.history).toBe(true)
    expect(fs.readFileSync(path.join(exampleDir, 'entities', 'characters', '林风.md'), 'utf8')).toContain(
      'availableFromChapter: ch-001',
    )

    const srcBook = makeTempDir('src-')
    fs.mkdirSync(path.join(srcBook, 'chapters', 'vol-01'), { recursive: true })
    fs.mkdirSync(path.join(srcBook, '.novel', 'cache'), { recursive: true })
    fs.writeFileSync(
      path.join(srcBook, 'chapters', 'vol-01', 'ch-001.md'),
      '---\nid: ch-001\ntitle: 断桥\nnovelcraftExample: true\n---\n雪夜。',
      'utf8',
    )
    fs.writeFileSync(path.join(srcBook, '.novel', 'cache', 'temp.json'), '{}', 'utf8')

    const cloned = makeTempDir('cloned-')
    const cloneRes = cloneBookDirectory(srcBook, cloned, '我的新书')
    expect(cloneRes.history).toBe(true)
    const clonedCh = fs.readFileSync(path.join(cloned, 'chapters', 'vol-01', 'ch-001.md'), 'utf8')
    expect(clonedCh).not.toContain('novelcraftExample: true')
    expect(clonedCh).toContain('雪夜。')
    expect(fs.existsSync(path.join(cloned, '.novel', 'cache', 'temp.json'))).toBe(false)
    expect(fs.existsSync(path.join(cloned, '.gitignore'))).toBe(true)
    expect(inspectBookMetadata(cloned).title).toBe('我的新书')
  })

  test('active-book 指针与 resolveMcpBookRoot 支持单书直通与父书柜精准路由', () => {
    const shelf = makeTempDir('mcp-shelf-')
    const bookA = path.join(shelf, '书甲')
    const bookB = path.join(shelf, '书乙')
    fs.mkdirSync(path.join(bookA, 'chapters'), { recursive: true })
    fs.mkdirSync(path.join(bookB, 'chapters'), { recursive: true })
    fs.writeFileSync(path.join(bookA, 'chapters', 'ch-a.md'), '---\nid: ch-a\ntitle: 甲\n---\n内容甲', 'utf8')
    fs.writeFileSync(path.join(bookB, 'chapters', 'ch-b.md'), '---\nid: ch-b\ntitle: 乙\n---\n内容乙', 'utf8')

    // Single-book mode writes no pointer file
    expect(writeActiveBookPointer(bookA, bookA)).toBeNull()
    expect(fs.existsSync(activeBookPointerPath(bookA))).toBe(false)

    // Multi-book parent without pointer throws helpful Chinese disambiguation error
    expect(() => resolveMcpBookRoot(shelf)).toThrow('多部书稿')

    // Task ID routes unambiguously even without pointer
    const taskMetaDir = path.join(bookB, '.novel', 'tasks', 'records', 't-123')
    fs.mkdirSync(taskMetaDir, { recursive: true })
    fs.writeFileSync(path.join(taskMetaDir, 'meta.json'), '{}', 'utf8')
    expect(path.resolve(resolveMcpBookRoot(shelf, { taskId: 't-123' }))).toBe(path.resolve(bookB))

    // Unique chapter path routes unambiguously
    expect(path.resolve(resolveMcpBookRoot(shelf, { chapterPath: 'chapters/ch-a.md' }))).toBe(path.resolve(bookA))

    // Pointer selects active book for active-context queries
    expect(writeActiveBookPointer(shelf, bookB)).not.toBeNull()
    expect(path.resolve(readActiveBookPointer(shelf)!.activeBookRoot)).toBe(path.resolve(bookB))
    expect(path.resolve(resolveMcpBookRoot(shelf))).toBe(path.resolve(bookB))

    // Direct book root passes straight through
    expect(path.resolve(resolveMcpBookRoot(bookA))).toBe(path.resolve(bookA))
  })
})
