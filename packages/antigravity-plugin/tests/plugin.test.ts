import { checkPluginPrivacy } from './privacyProbe'
import { writeActiveWritingContext, readAgentActivity } from '../../core/src/agentBridge'
import {
  createManagedRevisionTask,
  readRevisionTaskRecord,
  updateRevisionTaskStatus,
} from '../../core/src/taskStore'
import { createRevisionTask } from '../../core/src/workspace'
import { chapterScope, documentCacheKey } from '../../core/src/git'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'

const pluginDir = path.resolve(import.meta.dir, '..')
const tempDirs: string[] = []

function makeWorkspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novelcraft-plugin-'))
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

describe('Antigravity Plugin PreToolUse Hook 与 Stdio MCP Server 集成验收', () => {
  test('PreToolUse Hook 在编辑 chapters/**/*.md 前自动生成改前隐形基线并返回合法 protojson allow', () => {
    const root = makeWorkspace()
    const chDir = path.join(root, 'chapters', 'vol-01')
    fs.mkdirSync(chDir, { recursive: true })
    const chFile = path.join(chDir, 'ch-001.md')
    fs.writeFileSync(chFile, '---\nid: ch-001\ntitle: 断桥\n---\n改前原始段落。', 'utf8')

    const hookPayload = JSON.stringify({
      conversationId: 'conv-1',
      workspacePaths: [root],
      cwd: root,
      hookEventName: 'PreToolUse',
      stepIdx: 1,
      toolCall: {
        id: 'call-1',
        name: 'edit_file',
        args: { Path: chFile },
      },
    })

    const stdout = execFileSync('bun', [path.join(pluginDir, 'src', 'pre-edit-hook.ts')], {
      input: hookPayload,
      encoding: 'utf8',
    })
    expect(JSON.parse(stdout)).toEqual({ decision: 'allow' })

    const key = documentCacheKey(chapterScope(root, 'chapters/vol-01/ch-001.md'))
    const cached = path.join(root, '.novel', 'cache', 'last-baseline', key + '.md')
    expect(fs.existsSync(cached)).toBe(true)
    expect(fs.readFileSync(cached, 'utf8')).toContain('改前原始段落。')
    const lexicon = path.join(root, '.novel', 'lexicon')
    fs.mkdirSync(lexicon, { recursive: true })
    fs.writeFileSync(path.join(lexicon, 'banned_words.txt'), '待查词')
    fs.writeFileSync(chFile, '---\nid: ch-001\n---\n待查词')
    const post = execFileSync('bun', [path.join(pluginDir, 'src', 'pre-edit-hook.ts')], {
      input: JSON.stringify({ ...JSON.parse(hookPayload), hookEventName: 'PostToolUse', result: '已写入' }),
      encoding: 'utf8',
    })
    expect(JSON.parse(post).overwriteResult).toContain('已写入\n墨枢校对建议')
    expect(fs.readFileSync(cached, 'utf8')).toContain('改前原始段落。')
  })

  test('Stdio MCP Server 正确响应 initialize、tools/list 以及多版本原典与实盘数值漂移查询', () => {
    const root = makeWorkspace()
    fs.mkdirSync(path.join(root, 'sources'), { recursive: true })
    fs.mkdirSync(path.join(root, 'results'), { recursive: true })
    fs.mkdirSync(path.join(root, 'chapters'), { recursive: true })

    fs.writeFileSync(path.join(root, 'results', 'dos.json'), JSON.stringify({ bandgap_ev: 1.38 }), 'utf8')
    fs.writeFileSync(
      path.join(root, 'sources', 'kant.md'),
      [
        '---',
        'id: krv',
        'name: 先验统觉',
        'type: source',
        'dataFile: results/dos.json',
        'dataKey: bandgap_ev',
        'unit: eV',
        '---',
        '导言',
        '## A版',
        '三重综合。',
        '## B版',
        '我思伴随一切表象。',
      ].join('\n'),
      'utf8',
    )
    fs.writeFileSync(
      path.join(root, 'chapters', 'ch-01.md'),
      '---\nid: ch-01\ntitle: 导论\n---\n先验统觉与带隙 1.42 eV [@krv] 核对。',
      'utf8',
    )

    const requests = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'novel_query_entry',
          arguments: { workspaceRoot: root, query: '先验统觉' },
        },
      },
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'novel_lint_chapter',
          arguments: { workspaceRoot: root, chapterPath: 'ch-01' },
        },
      },
    ]

    const input = requests.map((r) => JSON.stringify(r)).join('\n') + '\n'
    const stdout = execFileSync('bun', [path.join(pluginDir, 'src', 'mcp-server.ts')], {
      input,
      encoding: 'utf8',
    })

    const responses = stdout
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { id: number; result: Record<string, unknown> })

    expect(responses.length).toBe(4)
    const tools = responses[1].result.tools as { name: string }[]
    expect(tools.map((t) => t.name)).toContain('novel_switch_branch')
    expect(tools.map((t) => t.name)).toContain('novel_check_revision_task')
    expect(tools.map((t) => t.name)).toContain('novel_get_active_writing_context')
    expect(tools.map((t) => t.name)).toContain('novel_query_character_at_time')
    expect(tools.map((t) => t.name)).toContain('novel_submit_revision_result')
    expect(tools.map((t) => t.name)).toContain('novel_search_passages')
    expect(tools.map((t) => t.name)).toContain('novel_check_data_drift')
    expect(tools.map(t=>t.name)).toContain('novel_trace_evidence')
    expect(tools.length).toBe(17)
    expect(new Set(tools.map((t) => t.name)).size).toBe(17)

    const entryResult = JSON.parse((responses[2].result.content as Array<{ text: string }>)[0].text) as {
      found: boolean
      entry: { variants: unknown[] }
    }
    expect(entryResult.found).toBe(true)
    expect(entryResult.entry.variants.length).toBe(2)

    const lintResult = JSON.parse((responses[3].result.content as Array<{ text: string }>)[0].text) as {
      diagnostics: Array<{ kind: string; replacement?: string }>
    }
    expect(lintResult.diagnostics.some((d) => d.kind === 'drift' && d.replacement === '1.38 eV')).toBe(true)
  })
})
test('新建示例书、拒绝重复覆盖、创建及切换剧情线', () => {
  const root = makeWorkspace()
  const calls = [
    ['novel_init_project', { title: '试稿', example: true }],
    ['novel_init_project', { title: '重复' }],
    ['novel_create_branch', { slug: 'lake', displayName: '湖畔' }],
    ['novel_switch_branch', { branch: 'story/lake' }],
    ['novel_list_branches', {}],
  ] as const
  const input =
    calls
      .map(([name, args], id) =>
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: { name, arguments: { workspaceRoot: root, ...args } },
        }),
      )
      .join('\n') + '\n'
  const rows = execFileSync('bun', [path.join(pluginDir, 'src', 'mcp-server.ts')], {
    input,
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
  const result = rows.map((line) => JSON.parse(line).result)
  expect(JSON.parse(result[0].content[0].text).history).toBe(true)
  expect(result[1].isError).toBe(true)
  expect(JSON.parse(result[2].content[0].text).ok).toBe(true)
  expect(JSON.parse(result[3].content[0].text).ok).toBe(true)
  expect(JSON.parse(result[4].content[0].text).branches).toContainEqual(
    expect.objectContaining({ current: true, name: 'story/lake' }),
  )
})

test('助手写入核对仅返回结果，不传回原稿，改稿后旧任务失效', () => {
  const root = makeWorkspace()
  const chapterPath = 'chapters/第一章 断桥.md'
  fs.mkdirSync(path.join(root, 'chapters'))
  const target = path.join(root, chapterPath)
  const source = '雪夜。<!-- @note: 私人批注 -->'
  fs.writeFileSync(target, source)
  const task = createRevisionTask(root, chapterScope(root, chapterPath), source, '润色雪夜')
  const check = () => {
    const input = JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'novel_check_revision_task', arguments: { workspaceRoot: root, chapterPath, taskId: task.id } },
    }) + '\n'
    const out = execFileSync('bun', [path.join(pluginDir, 'src', 'mcp-server.ts')], { input, encoding: 'utf8' })
    expect(out).not.toContain('私人批注')
    return JSON.parse(JSON.parse(out).result.content[0].text).ok
  }
  expect(check()).toBe(true)
  fs.writeFileSync(target, '外部已修改。')
  expect(check()).toBe(false)
})

test('MCP novel_query_entry 识别同名候选并支持唯一编号精确定位与分卷引用反查', () => {
  const root = makeWorkspace()
  fs.mkdirSync(path.join(root, 'entities', 'characters'), { recursive: true })
  fs.mkdirSync(path.join(root, 'chapters', 'vol-01-青云初起'), { recursive: true })
  fs.writeFileSync(
    path.join(root, 'entities', 'characters', '林风-外门.md'),
    '---\nid: char-lin-1\nname: 林风\ntype: character\nsummary: 外门弟子\n---\n持青钢剑。\n',
    'utf8',
  )
  fs.writeFileSync(
    path.join(root, 'entities', 'characters', '林风-魔修.md'),
    '---\nid: char-lin-2\nname: 林风\ntype: character\nsummary: 魔修剑客\n---\n持赤煞剑。\n',
    'utf8',
  )
  fs.writeFileSync(
    path.join(root, 'chapters', 'vol-01-青云初起', 'ch-001.md'),
    '---\nid: ch-001\ntitle: 断桥听雪\n---\n林风遇见 [@char-lin-2]。\n',
    'utf8',
  )

  const calls = [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'novel_query_entry', arguments: { workspaceRoot: root, query: '林风' } },
    },
    {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'novel_query_entry', arguments: { workspaceRoot: root, query: 'char-lin-2' } },
    },
  ]
  const stdout = execFileSync('bun', [path.join(pluginDir, 'src', 'mcp-server.ts')], {
    input: calls.map((c) => JSON.stringify(c)).join('\n') + '\n',
    encoding: 'utf8',
  })
  const [ambiguousResp, exactResp] = stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(JSON.parse(line).result.content[0].text))

  expect(ambiguousResp.ambiguous).toBe(true)
  expect(ambiguousResp.candidates).toHaveLength(2)
  expect(exactResp.ambiguous).toBe(false)
  expect(exactResp.entry.id).toBe('char-lin-2')
  expect(exactResp.references[0].volume).toBe('第1卷 青云初起')
  expect(exactResp.references[0].hitCount).toBe(2)
})

test('0.6.1 MCP novel_get_active_writing_context 与 PreToolUse/PostToolUse 活动心跳联动', () => {
  const root = makeWorkspace()
  fs.mkdirSync(path.join(root, 'chapters', 'vol-01'), { recursive: true })
  fs.mkdirSync(path.join(root, 'entities', 'characters'), { recursive: true })
  const chFile = path.join(root, 'chapters', 'vol-01', 'ch-001.md')
  fs.writeFileSync(chFile, '---\nid: ch-001\ntitle: 断桥听雪\n---\n林风提剑立于桥头。\n', 'utf8')
  fs.writeFileSync(
    path.join(root, 'entities', 'characters', '林风.md'),
    '---\nid: char-lin\nname: 林风\ntype: character\nsummary: 外门弟子\navailableFromChapter: ch-001\n---\n左手旧伤。\n',
    'utf8',
  )

  execFileSync('git', ['init', '-b', 'main'], { cwd: root, windowsHide: true })
  writeActiveWritingContext(root, {
    branch: 'main',
    chapterId: 'ch-001',
    chapterTitle: '断桥听雪',
    chapterPath: 'chapters/vol-01/ch-001.md',
    line: 0,
    fromOffset: 0,
    toOffset: 8,
    selectionText: '林风提剑立于桥头',
    taskId: 'task-demo-01',
    taskPath: '.novel/tasks/records/task-demo-01/task.md',
    updatedAt: Date.now(),
  })

  const req =
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'novel_get_active_writing_context', arguments: { workspaceRoot: root } },
    }) + '\n'
  const stdout = execFileSync('bun', [path.join(pluginDir, 'src', 'mcp-server.ts')], {
    input: req,
    encoding: 'utf8',
  })
  const payload = JSON.parse(JSON.parse(stdout).result.content[0].text) as {
    found: boolean
    activeContext: { chapterPath: string; selectionText: string; taskId?: string }
    contextPack?: { totalTokens: number }
  }
  expect(payload.found).toBe(true)
  expect(payload.activeContext.chapterPath).toBe('chapters/vol-01/ch-001.md')
  expect(payload.activeContext.selectionText).toBe('林风提剑立于桥头')
  expect(payload.activeContext.taskId).toBe('task-demo-01')
  const pointer = path.join(root,'.novel','cache','active-context.json')
  const json = JSON.parse(fs.readFileSync(pointer,'utf8'))
  const readUsing = (bookRoot: string) => {
    fs.writeFileSync(pointer, JSON.stringify({...json,bookRoot}))
    const reply = execFileSync('bun', [path.join(pluginDir, 'src', 'mcp-server.ts')], {
      input: req, encoding: 'utf8', windowsHide:true,
    })
    return JSON.parse(JSON.parse(reply).result.content[0].text).found
  }
  if (process.platform === 'win32' && /^[a-z]:/i.test(root)) {
    expect(readUsing(root[0].toUpperCase() + root.slice(1))).toBe(true)
    expect(readUsing(root[0].toLowerCase() + root.slice(1))).toBe(true)
  }
  expect(readUsing(path.join(root, '另一本书'))).toBe(false)
  fs.writeFileSync(pointer,JSON.stringify(json))
  expect(payload.contextPack?.totalTokens).toBeGreaterThan(0)
  // MCP 调用结束后心跳归位为 idle
  expect(readAgentActivity(root).status).toBe('idle')

  // PreToolUse 写入 editing 心跳，PostToolUse 归位 idle
  const baseHook = {
    conversationId: 'conv-hb',
    workspacePaths: [root],
    cwd: root,
    stepIdx: 1,
    toolCall: { id: 'c1', name: 'edit_file', args: { Path: chFile } },
  }
  execFileSync('bun', [path.join(pluginDir, 'src', 'pre-edit-hook.ts')], {
    input: JSON.stringify({ ...baseHook, hookEventName: 'PreToolUse' }),
    encoding: 'utf8',
  })
  expect(readAgentActivity(root).status).toBe('editing')

  execFileSync('bun', [path.join(pluginDir, 'src', 'pre-edit-hook.ts')], {
    input: JSON.stringify({ ...baseHook, hookEventName: 'PostToolUse', result: 'ok' }),
    encoding: 'utf8',
  })
  expect(readAgentActivity(root).status).toBe('idle')
})

test('0.7.0 MCP novel_query_character_at_time 按故事时间与剧情线还原人物并阻断剧透', () => {
  const root = makeWorkspace()
  fs.mkdirSync(path.join(root, 'chapters', 'vol-01'), { recursive: true })
  fs.mkdirSync(path.join(root, 'entities', 'characters'), { recursive: true })
  fs.writeFileSync(
    path.join(root, 'chapters', 'vol-01', 'ch-003.md'),
    '---\nid: ch-003\ntitle: 寒夜受伤\nstoryTime: 3\n---\n林风在断桥受伤，误提太虚青莲剑。\n',
    'utf8',
  )
  fs.writeFileSync(
    path.join(root, 'chapters', 'vol-01', 'ch-010.md'),
    '---\nid: ch-010\ntitle: 密室秘辛\nstoryTime: 10\n---\n林风得知禁地秘辛。\n',
    'utf8',
  )
  fs.writeFileSync(
    path.join(root, 'chapters', 'vol-01', 'ch-100.md'),
    '---\nid: ch-100\ntitle: 剑冢得宝\nstoryTime: 100\n---\n林风拔出太虚青莲剑。\n',
    'utf8',
  )
  fs.writeFileSync(
    path.join(root, 'entities', 'characters', '林风.md'),
    [
      '---',
      'id: char-lin',
      'name: 林风',
      'type: character',
      'timeline:',
      '  - id: ev-1',
      '    kind: state',
      '    chapter: ch-003',
      '    summary: 左臂受伤',
      '    fields:',
      '      伤势: 左臂寒毒重伤',
      '  - id: ev-2',
      '    kind: knowledge',
      '    chapter: ch-010',
      '    summary: 得知禁地秘辛',
      '    keyword: 禁地秘辛',
      '  - id: ev-3',
      '    kind: item',
      '    chapter: ch-100',
      '    branch: main',
      '    summary: 获得太虚青莲剑',
      '    keyword: 太虚青莲剑',
      '---',
      '外门剑修。',
    ].join('\n'),
    'utf8',
  )

  const calls = [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'novel_query_character_at_time',
        arguments: { workspaceRoot: root, entryKey: '林风', chapterPath: 'ch-003', branch: 'main' },
      },
    },
    {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'novel_query_character_at_time',
        arguments: { workspaceRoot: root, entryKey: '林风', chapterPath: 'ch-100', branch: 'story/heihua' },
      },
    },
  ]
  const stdout = execFileSync('bun', [path.join(pluginDir, 'src', 'mcp-server.ts')], {
    input: calls.map((c) => JSON.stringify(c)).join('\n') + '\n',
    encoding: 'utf8',
  })
  const [ch3Res, ch100HeihuaRes] = stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(JSON.parse(line).result.content[0].text))

  expect(ch3Res.found).toBe(true)
  expect(ch3Res.snapshot.currentState['伤势']).toBe('左臂寒毒重伤')
  expect(ch3Res.snapshot.knowledge).toHaveLength(0)
  expect(ch3Res.snapshot.items).toHaveLength(0)
  expect(ch3Res.snapshot.hiddenFutureCount).toBe(2)
  expect(ch3Res.timelineDiagnostics.some((d: { title: string }) => d.title.includes('物品提前出现'))).toBe(true)

  expect(ch100HeihuaRes.found).toBe(true)
  expect(ch100HeihuaRes.snapshot.items).toHaveLength(0)
  expect(ch100HeihuaRes.snapshot.hiddenBranchCount).toBe(1)
})

test('0.8.0 MCP novel_submit_revision_result 记录独立工单回执并拒绝静默覆盖磁盘原稿', () => {
  const root = makeWorkspace()
  fs.mkdirSync(path.join(root, 'chapters', 'vol-01'), { recursive: true })
  const chRel = 'chapters/vol-01/ch-001.md'
  const chAbs = path.join(root, 'chapters', 'vol-01', 'ch-001.md')
  const baseRaw = '---\nid: ch-001\ntitle: 断桥听雪\n---\n原第一段。\n\n原第二段。\n'
  fs.writeFileSync(chAbs, baseRaw, 'utf8')

  const created = createManagedRevisionTask(root, {
    sourcePath: chRel,
    chapterId: 'ch-001',
    chapterTitle: '断桥听雪',
    originalRaw: baseRaw,
    baseParagraphs: ['原第一段。', '原第二段。'],
    line: 1,
    fromOffset: 0,
    toOffset: 5,
    selectionText: '原第二段。',
    instruction: '润色第二段',
    markdown: '# 工单',
  }).record

  // 作者修改磁盘上的第一段
  const authorDisk = '---\nid: ch-001\ntitle: 断桥听雪\n---\n作者新改第一段。\n\n原第二段。\n'
  fs.writeFileSync(chAbs, authorDisk, 'utf8')

  const calls = [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'novel_submit_revision_result',
        arguments: {
          workspaceRoot: root,
          taskId: created.id,
          chapterPath: 'chapters/vol-01/ch-999.md',
          revisedParagraphs: ['原第一段。', '助手改写第二段。'],
        },
      },
    },
    {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'novel_submit_revision_result',
        arguments: {
          workspaceRoot: root,
          taskId: created.id,
          chapterPath: chRel,
          replacement: '助手改写第二段。',
          proposals: [{ from: '原第二段。', to: '助手改写第二段。', why: '增强画面细节' }],
          summary: '已润色第二段',
        },
      },
    },
  ]

  const stdout = execFileSync('bun', [path.join(pluginDir, 'src', 'mcp-server.ts')], {
    input: calls.map((c) => JSON.stringify(c)).join('\n') + '\n',
    encoding: 'utf8',
  })
  const [wrongPathRes, okRes] = stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(JSON.parse(line).result.content[0].text))

  expect(wrongPathRes.ok).toBe(false)
  expect(okRes.ok).toBe(true)
  expect(okRes.staleAgainstDisk).toBe(true)
  expect(JSON.stringify(okRes)).not.toContain('原第一段')
  expect(okRes.record).toBeUndefined()
  // 磁盘原稿绝不被静默覆盖
  expect(fs.readFileSync(chAbs, 'utf8')).toBe(authorDisk)

  const persisted = readRevisionTaskRecord(root, created.id)!
  expect(persisted.status).toBe('pending_review')
  expect(persisted.resultParagraphs).toEqual(['原第一段。', '助手改写第二段。'])
  expect(persisted.proposals?.[0]?.why).toBe('增强画面细节')
  expect(persisted.resultRaw).toContain('助手改写第二段。')

  // 验收回归 #3：完成后重复相同提交按幂等成功，迟到不同结果拒绝重开并保留原回执与归档迟到版本
  updateRevisionTaskStatus(root, created.id, 'completed')
  const lateCalls = [
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'novel_submit_revision_result',
        arguments: {
          workspaceRoot: root,
          taskId: created.id,
          chapterPath: chRel,
          revisedParagraphs: ['原第一段。', '助手改写第二段。'],
        },
      },
    },
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'novel_submit_revision_result',
        arguments: {
          workspaceRoot: root,
          taskId: created.id,
          chapterPath: chRel,
          revisedParagraphs: ['原第一段。', '迟到的旧结果。'],
        },
      },
    },
  ]
  const lateStdout = execFileSync('bun', [path.join(pluginDir, 'src', 'mcp-server.ts')], {
    input: lateCalls.map((c) => JSON.stringify(c)).join('\n') + '\n',
    encoding: 'utf8',
  })
  const [sameRetryRes, lateDiffRes] = lateStdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(JSON.parse(line).result.content[0].text))

  expect(sameRetryRes.ok).toBe(true)
  expect(sameRetryRes.idempotent).toBe(true)
  expect(lateDiffRes.ok).toBe(false)
  expect(lateDiffRes.rejectedCompleted).toBe(true)
  expect(lateDiffRes.archivedLateResultPath).toBeTruthy()
  const finalRec = readRevisionTaskRecord(root, created.id)!
  expect(finalRec.status).toBe('completed')
  expect(finalRec.resultParagraphs).toEqual(['原第一段。', '助手改写第二段。'])
  expect(fs.readFileSync(chAbs, 'utf8')).toBe(authorDisk)
})

test('0.9.0 父级书柜多子书 MCP 路由与官方示例书开箱上下文详情', () => {
  const { writeActiveBookPointer } = require('../../core/src/agentBridge') as typeof import('../../core/src/agentBridge')
  const shelf = makeWorkspace()
  execFileSync('git', ['init', '-b', 'main'], { cwd: shelf, windowsHide: true })
  const bookA = path.join(shelf, '书甲')
  const bookB = path.join(shelf, '书乙')
  fs.mkdirSync(path.join(bookA, 'chapters'), { recursive: true })
  fs.mkdirSync(path.join(bookB, 'chapters'), { recursive: true })
  fs.writeFileSync(path.join(bookA, 'chapters', 'ch-001.md'), '---\nid: ch-001\ntitle: 甲开篇\n---\n甲书正文。', 'utf8')
  fs.writeFileSync(path.join(bookB, 'chapters', 'ch-001.md'), '---\nid: ch-001\ntitle: 乙开篇\n---\n乙书正文。', 'utf8')
  writeActiveBookPointer(shelf, bookB)
  writeActiveWritingContext(bookB, {
    branch: 'main',
    chapterPath: 'chapters/ch-001.md',
    chapterId: 'ch-001',
    chapterTitle: '乙开篇',
    line: 0,
    fromOffset: 0,
    toOffset: 4,
    selectionText: '乙书正文',
  })

  const exampleRoot = path.join(makeWorkspace(), '示例')
  fs.cpSync(path.resolve(pluginDir, '..', '..', 'examples', '青云问道'), exampleRoot, {
    recursive: true, filter: src => path.basename(src) !== '.novel',
  })
  const calls = [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'novel_get_active_writing_context', arguments: { workspaceRoot: shelf } },
    },
    {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'novel_get_writing_context',
        arguments: { workspaceRoot: exampleRoot, chapterPath: 'ch-001' },
      },
    },
    ...['书甲/chapters/ch-001.md', '书甲\\chapters\\ch-001.md'].map((chapterPath, i) => ({
      jsonrpc: '2.0', id: 3 + i, method: 'tools/call',
      params: { name: 'novel_get_writing_context', arguments: { workspaceRoot: shelf, chapterPath } },
    })),
  ]
  const stdout = execFileSync('bun', [path.join(pluginDir, 'src', 'mcp-server.ts')], {
    input: calls.map((c) => JSON.stringify(c)).join('\n') + '\n',
    encoding: 'utf8',
  })
  const [activeResp, exampleResp, ...routed] = stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(JSON.parse(line).result.content[0].text))

  expect(activeResp.found).toBe(true)
  expect(activeResp.activeContext.chapterTitle).toBe('乙开篇')
  expect(routed).toHaveLength(2)
  for (const result of routed) expect(result.markdown).toContain('甲开篇')

  expect(exampleResp.markdown).toContain('寒毒自左腕顺经脉上行三寸')
  expect(exampleResp.markdown).toContain('青云宗戒律堂执事')
  expect(exampleResp.markdown).toContain('不得在凡人居所外放灵力')

  // PreToolUse Hook resolves nested book root inside parent bookshelf cleanly
  const targetFile = path.join(bookA, 'chapters', 'ch-001.md')
  const hookOut = execFileSync('bun', [path.join(pluginDir, 'src', 'pre-edit-hook.ts')], {
    input: JSON.stringify({
      workspacePaths: [shelf],
      hookEventName: 'PreToolUse',
      toolCall: { id: 'c-1', name: 'edit_file', args: { Path: targetFile } },
    }),
    encoding: 'utf8',
  })
  expect(JSON.parse(hookOut)).toEqual({ decision: 'allow' })
  const key = documentCacheKey(chapterScope(bookA, 'chapters/ch-001.md'))
  expect(fs.existsSync(path.join(bookA, '.novel', 'cache', 'last-baseline', key + '.md'))).toBe(true)
  expect(fs.existsSync(path.join(bookB, '.novel', 'cache', 'last-baseline', key + '.md'))).toBe(false)
})

test('预览 14 MCP novel_search_passages 与 novel_check_data_drift（渡口派生重算与排除台词/近似）', () => {
  const root = makeWorkspace()
  fs.mkdirSync(path.join(root, 'chapters'), { recursive: true })
  fs.mkdirSync(path.join(root, 'entities'), { recursive: true })
  fs.mkdirSync(path.join(root, 'results'), { recursive: true })
  fs.writeFileSync(path.join(root, 'book.yaml'), 'title: 渡口考据\nkind: academic\n', 'utf8')
  fs.writeFileSync(path.join(root, 'results', 'ferry.json'), JSON.stringify({ speed: 0.8 }), 'utf8')
  fs.writeFileSync(
    path.join(root, 'entities', 'ferry.md'),
    [
      '---',
      'id: ferry',
      'name: 渡口',
      'type: data',
      'dataBindings:',
      '  - id: ferry-time',
      '    file: results/ferry.json',
      '    key: crossing_s',
      '    unit: 秒',
      '    formula: distance / speed',
      '    inputs:',
      '      distance: 360',
      '      speed:',
      '        file: results/ferry.json',
      '        key: speed',
      '---',
      '渡口横渡时长推导。',
    ].join('\n'),
    'utf8',
  )
  fs.writeFileSync(
    path.join(root, 'chapters', '01.md'),
    '---\nid: ch-01\ntitle: 第一章\norder: 1\n---\n风起了。灯灭了。私印落地。\n\n按新流速计算横渡用时 300 秒 [@ferry:ferry-time]。\n',
    'utf8',
  )
  fs.writeFileSync(
    path.join(root, 'chapters', '02.md'),
    '---\nid: ch-02\ntitle: 第二章\norder: 2\n---\n船夫说：“怕是要 300 秒才到。” [@ferry:ferry-time]\n\n大约需要 300 秒左右 [@ferry:ferry-time]。\n\n后文再次提到私印。\n',
    'utf8',
  )

  const calls = [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'novel_search_passages',
        arguments: { workspaceRoot: root, query: '灯灭了。私印', upToChapter: 'ch-01' },
      },
    },
    {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'novel_check_data_drift',
        arguments: { workspaceRoot: root },
      },
    },
  ]
  const stdout = execFileSync('bun', [path.join(pluginDir, 'src', 'mcp-server.ts')], {
    input: calls.map((c) => JSON.stringify(c)).join('\n') + '\n',
    encoding: 'utf8',
  })
  const [searchResp, driftResp] = stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(JSON.parse(line).result.content[0].text))

  expect(searchResp.total).toBe(1)
  expect(searchResp.passages[0].source).toBe('chapters/01.md')
  expect(searchResp.passages[0].text).toBe('灯灭了。私印落地。')

  expect(driftResp.updates).toHaveLength(1)
  expect(driftResp.updates[0].replacement).toBe('450 秒')
  expect(driftResp.excluded.map((e: { reason: string }) => e.reason).sort()).toEqual(['approx', 'dialogue'])
  expect(driftResp.model.metrics[0].liveValue).toBe(450)
  expect(driftResp.model.metrics[0].usages[0]).not.toHaveProperty('preview')
})

test('扁平正文先留改前基线再核对工单，README 不生成基线', () => {
  const root = makeWorkspace()
  fs.writeFileSync(path.join(root,'book.yaml'), 'title: 纸伞')
  for (const chapterPath of ['第一章 雪夜.markdown', 'README.md']) {
    const target = path.join(root,chapterPath)
    const source = '纸伞。<!-- 私人批注 -->'
    fs.writeFileSync(target, source)
    const scope = chapterScope(root,chapterPath)
    const task = createRevisionTask(root,scope,source,'核对')
    const input = JSON.stringify({
      workspacePaths:[root],hookEventName:'PreToolUse',
      toolCall:{name:'edit_file',args:{Path:target}},
    })
    execFileSync('bun',[path.join(pluginDir,'src','pre-edit-hook.ts')],{input})
    const expected = chapterPath !== 'README.md'
    expect(fs.existsSync(path.join(root,'.novel','cache','last-baseline',documentCacheKey(scope)+'.md'))).toBe(expected)
    const query = JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{
      name:'novel_check_revision_task',arguments:{workspaceRoot:root,chapterPath,taskId:task.id}
    }})+'\n'
    const out = execFileSync('bun',[path.join(pluginDir,'src','mcp-server.ts')],{input:query,encoding:'utf8'})
    expect(out).not.toContain('私人批注')
    expect(JSON.parse(JSON.parse(out).result.content[0].text).ok).toBe(expected)
  }
})

test('指定截止章时不回退到全书，限定核对文件时不夹带其他数据', () => {
  const root = makeWorkspace()
  fs.writeFileSync(path.join(root,'book.yaml'), 'title: 截止章')
  fs.mkdirSync(path.join(root,'results'))
  fs.writeFileSync(path.join(root,'results','speed.json'),'{"speed":1.5}')
  fs.writeFileSync(path.join(root,'01.md'),'---\ntitle: 风雪\n---\n纸伞。')
  fs.writeFileSync(path.join(root,'02.md'),'---\ntitle: 风雪\n---\n纸伞的秘密。此处 0.5 [@speed]。')
  const requests = ['风雪','缺章','', '01.md'].map((upToChapter,id) => ({
    jsonrpc:'2.0',id:id+1,method:'tools/call',params:{name:'novel_search_passages',
      arguments:{workspaceRoot:root,query:'纸伞',upToChapter}},
  }))
  const check = {jsonrpc:'2.0',id:5,method:'tools/call',params:{name:'novel_check_data_drift',
    arguments:{workspaceRoot:root,filterFile:'results/other.json'}}}
  const input = [...requests,check].map(row=>JSON.stringify(row)).join('\n')+'\n'
  const text = execFileSync('bun',[path.join(pluginDir,'src','mcp-server.ts')],{input,encoding:'utf8'})
  expect(text).not.toContain('秘密')
  const rows = text.trim().split('\n').map(line=>JSON.parse(line).result)
  for (const row of rows.slice(0,3)) expect(row.isError).toBe(true)
  expect(JSON.parse(rows[3].content[0].text).total).toBe(1)
  expect(JSON.parse(rows[4].content[0].text).updates).toEqual([])
})

test('预览 21 MCP novel_search_passages 与 novel_lint_chapter 屏蔽私人批注及异线词条', () => {
  const root = makeWorkspace()
  fs.mkdirSync(path.join(root, 'chapters'), { recursive: true })
  fs.mkdirSync(path.join(root, 'entities'), { recursive: true })
  fs.writeFileSync(path.join(root, 'book.yaml'), 'title: 隔离核查\nkind: novel\n', 'utf8')
  fs.writeFileSync(
    path.join(root, 'chapters', '01.md'),
    '---\nid: ch-01\ntitle: 第一章\n---\n灯灭了。<!-- @note: 绝密私人批注 -->\n',
    'utf8',
  )
  fs.writeFileSync(
    path.join(root, 'entities', 'alt-only.md'),
    '---\nid: alt-only\nname: 支线专有词\ntype: character\nbranch: story/other\navailableFromChapter: ch-01\n---\n异线。\n',
    'utf8',
  )
  execFileSync('git', ['init', '-b', 'main'], { cwd: root, windowsHide: true })
  const calls = [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'novel_search_passages', arguments: { workspaceRoot: root, query: '绝密私人批注' } },
    },
    {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'novel_lint_chapter', arguments: { workspaceRoot: root, chapterPath: 'chapters/01.md' } },
    },
  ]
  const out = execFileSync('bun', [path.join(pluginDir, 'src', 'mcp-server.ts')], {
    input: calls.map((c) => JSON.stringify(c)).join('\n') + '\n',
    encoding: 'utf8',
  })
  expect(out).not.toContain('绝密私人批注')
  expect(out).not.toContain('支线专有词')
  const [searchRow, lintRow] = out
    .trim()
    .split('\n')
    .map((line) => JSON.parse(JSON.parse(line).result.content[0].text))
  expect(searchRow.total).toBe(0)
  expect((lintRow.diagnostics as Array<{ kind: string }>).some((d) => d.kind === 'note')).toBe(false)
})

test('助手在提取引用、校对和快照差异之前隔离私注，跨段、截短、禁用词和异线也不能带出私注', () => {
  const report = checkPluginPrivacy(makeWorkspace(), (name,input) =>
    execFileSync('bun',[path.join(pluginDir,'src',name+'.ts')],{input,encoding:'utf8'}))
  expect(report).toEqual({replies:8,blockedBackground:4,hooks:2,privateHits:0,publicHits:1,chapterUnchanged:true})
})
