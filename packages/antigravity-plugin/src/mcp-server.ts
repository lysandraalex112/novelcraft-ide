import fs from 'node:fs'
import path from 'node:path'
import {
  applyImportedTaskResult,
  assembleContextPack, findWritingLeads, evidencePosition,
  beginReading,
  buildDataWorkbenchModel,
  estimateTokens,
  EvidenceIndex, analyzeResearchClaims, potentialConflict,
  isBranchCompatible,
  planBoundDataUpdates,
  normalizeBookPath,
  readRevisionTaskRecord, readPublishedTicket,
  BookIndex, chapterForAssistant, publicParagraphs, withoutAuthorNotes, selectionTouchesNote,
  initNovelProject,
  createParallelBranch,
  switchParallelBranch,
  isGitRepo,
  chapterFromText,
  chapterScope,
  checkRevisionTask,
  computeProseDiff,
  computeWordStats,
  createEntryMatcher,
  isRecord,
  lintChapter,
  lintChapterTimeline,
  listBranches,
  listChapterSnapshots,
  loadLexiconConfig,
  loadStyleGuide,
  loadWorkspaceChapters,
  loadWorkspaceEntries,
  parseForeshadowingLedger,
  readActiveWritingContext,
  readFileAtBranch,
  readSnapshotContent,
  recordRevisionTaskResult,
  resolveEntityAtPoint,
  resolveMcpBookRoot,
  saveChapterSnapshot,
  storyBranch,
  toPosixRelativePath,
  updateEntityFileState,
  writeAgentActivity,
} from '../../core/src/index'

type JsonRpcRequest = {
  jsonrpc: '2.0'
  id?: string | number | null
  method: string
  params?: unknown
}

const rootField = { type: 'string', description: '书稿工作区的绝对路径' }
const TOOLS = [
  {
    name: 'novel_trace_evidence',
    description: '只读回查这处表达的前文、相反记载和来源，或根据作者明确要求查看牵连的后文。返回原文线索，不能视为已证实的事实。不可用于补充冻结的改稿工单。',
    inputSchema: {
      type:'object', additionalProperties:false,
      properties:{
        workspaceRoot:rootField, chapterPath:{type:'string',description:'本书章节相对路径'},
        line:{type:'integer',minimum:0,description:'段落下标，从 0 开始'},
        selectionText:{type:'string',description:'原段内唯一的连续选文，省略时回查整段'},
        direction:{type:'string',enum:['before','after'],description:'默认只看当时可用的前文。后文仅供作者通查，禁止携入续写。'},
        perspective:{type:'string',enum:['character','reader'],description:'默认按人物时点，按读者查阅不能推定人物知情'},
      },
      required:['workspaceRoot','chapterPath','line'],
    },
  },
  {
    name: 'novel_check_revision_task',
    description: '定向改稿写入前核对工单是否仍有效、剧情线和磁盘原稿是否一致。失败时停止改稿。',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceRoot: rootField,
        taskId: { type: 'string', description: '工单编号' },
        chapterPath: { type: 'string', description: '工单标注的章节相对路径' },
      },
      required: ['workspaceRoot', 'taskId', 'chapterPath'],
    },
  },
  {
    name: 'novel_submit_revision_result',
    description:
      '提交指定独立改稿工单的改稿回执与句级修改理由到工单记录目录（绝不静默覆盖磁盘原稿），供墨枢多任务队列乱序审阅与三方合并。',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceRoot: rootField,
        taskId: { type: 'string', description: '独立改稿工单编号' },
        chapterPath: { type: 'string', description: '工单标注的章节相对路径' },
        replacement: { type:'string', description:'仅提交选区替换文字，无需读取整章。与全文、段落互斥。' },
        revisedText: { type: 'string', description: '改后章节完整文本（与 revisedParagraphs 二选一）' },
        revisedParagraphs: {
          type: 'array',
          items: { type: 'string' },
          description: '改后段落数组（与 revisedText 二选一）',
        },
        proposals: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              from: { type: 'string' },
              to: { type: 'string' },
              why: { type: 'string' },
            },
            required: ['from', 'to', 'why'],
          },
          description: '可选：逐句修改理由列表',
        },
        summary: { type: 'string', description: '可选：本轮改稿摘要说明' },
      },
      required: ['workspaceRoot', 'taskId', 'chapterPath'],
    },
  },
  {
    name: 'novel_init_project',
    description: '在作者指定的空目录建立新书与本地版本历史，可选青云问道示例。',
    inputSchema: {
      type: 'object',
      properties: { workspaceRoot: rootField, title: { type: 'string' }, example: { type: 'boolean' } },
      required: ['workspaceRoot', 'title'],
    },
  },
  {
    name: 'novel_create_branch',
    description: '从当前提交建立剧情线，当前书稿保持打开。',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceRoot: rootField,
        slug: { type: 'string' },
        displayName: { type: 'string' },
        description: { type: 'string' },
      },
      required: ['workspaceRoot', 'slug', 'displayName'],
    },
  },
  {
    name: 'novel_switch_branch',
    description: '按作者明确要求切换已有剧情线。操作前先保存所有文档，磁盘上的未提交改动按分支暂存。',
    inputSchema: {
      type: 'object',
      properties: { workspaceRoot: rootField, branch: { type: 'string' } },
      required: ['workspaceRoot', 'branch'],
    },
  },
  {
    name: 'novel_get_active_writing_context',
    description:
      '读取作者在墨枢编辑器中刚框选的活动章节、选段位置、独立改稿工单编号与反剧透上下文包，减少手动粘贴。',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceRoot: rootField,
        budgetTokens: { type: 'number', description: '可选：最大 Token 预算（默认 6000）' },
      },
      required: ['workspaceRoot'],
    },
  },
  {
    name: 'novel_query_character_at_time',
    description:
      '按目标章节的故事时间与当前剧情线还原人物或设定的当时状态、所持物品、已知信息与未回收伏笔，自动屏蔽后续剧情与其他支线，并返回本章时间线/知情矛盾提示。',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceRoot: rootField,
        entryKey: { type: 'string', description: '人物或词条 ID、名称或别名' },
        chapterPath: { type: 'string', description: '目标章节相对路径或章节 ID' },
        branch: { type: 'string', description: '可选：指定查询的剧情线（默认当前分支）' },
      },
      required: ['workspaceRoot', 'entryKey', 'chapterPath'],
    },
  },
  {
    name: 'novel_get_writing_context',
    description:
      '按 Token 预算拼装当前章节的防吃书与学术考据上下文包（含文风规范、本章目标、关联人物/多版本原典、上游逻辑链依赖与实盘模拟数据）。',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceRoot: { type: 'string', description: '书稿或研究工作区根目录绝对路径' },
        chapterPath: { type: 'string', description: '目标章节文件路径或章节 ID（如 ch-001）' },
        selectionText: { type: 'string', description: '可选：仅围绕选定段落聚焦组装上下文' },
        budgetTokens: { type: 'number', description: '可选：最大 Token 预算（默认 6000）' },
      },
      required: ['workspaceRoot', 'chapterPath'],
    },
  },
  {
    name: 'novel_search_passages',
    description:
      '跨章只读检索正文句子（支持段内跨句命中与分页），可选 upToChapter 防止带入后文剧透。',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceRoot: rootField,
        query: { type: 'string', description: '待检索的原文字词' },
        offset: { type: 'number', description: '可选：分页起始偏移（默认 0）' },
        limit: { type: 'number', description: '可选：每页条数（1–100，默认 50）' },
        upToChapter: { type: 'string', description: '可选：仅检索截至该章节（含）的正文，防止剧透' },
      },
      required: ['workspaceRoot', 'query'],
    },
  },
  {
    name: 'novel_check_data_drift',
    description:
      '核对全书或指定实验数据文件的实盘数值、派生公式重算、缺失依赖与绑定漂移，自动排除人物台词与近似描述。',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceRoot: rootField,
        filterFile: { type: 'string', description: '可选：仅核对指定数据相对路径' },
      },
      required: ['workspaceRoot'],
    },
  },
  {
    name: 'novel_query_entry',
    description:
      '查询设定词条、多版本哲学/文献原典（如 A/B 版原文）或实盘实验数据绑定，并返回其上下游逻辑链与全书所有正文引用位置。',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceRoot: { type: 'string', description: '工作区根目录路径' },
        query: { type: 'string', description: '词条名称、ID、原语或别名' },
      },
      required: ['workspaceRoot', 'query'],
    },
  },
  {
    name: 'novel_lint_chapter',
    description:
      '执行 0-Token 确定性文稿校对：多口径字数统计、失效引用检测、工作区 JSON/YAML/CSV 实验数据数值漂移核对、敏感词与高频套话扫描。',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceRoot: { type: 'string', description: '工作区根目录路径' },
        chapterPath: { type: 'string', description: '目标章节路径或章节 ID' },
      },
      required: ['workspaceRoot', 'chapterPath'],
    },
  },
  {
    name: 'novel_chinese_diff',
    description: '对比当前章节与指定 Git 分支或历史快照的三段式中文/多语种词级差异。',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceRoot: { type: 'string', description: '工作区根目录路径' },
        chapterPath: { type: 'string', description: '目标章节路径或章节 ID' },
        compareBranch: {
          type: 'string',
          description: '可选：对比的 Git 分支名（如 main 或 story/heihua）',
        },
        snapshotRef: { type: 'string', description: '可选：对比的快照引用 ref' },
      },
      required: ['workspaceRoot', 'chapterPath'],
    },
  },
  {
    name: 'novel_save_snapshot',
    description: '为指定章节保存隐形历史快照或 AI 改前基线（不污染常规 Git 分支树）。',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceRoot: { type: 'string', description: '工作区根目录路径' },
        chapterPath: { type: 'string', description: '目标章节路径或章节 ID' },
        kind: { type: 'string', enum: ['pre-ai', 'manual'], description: '快照类型' },
      },
      required: ['workspaceRoot', 'chapterPath'],
    },
  },
  {
    name: 'novel_list_branches',
    description: '列出当前工作区的主线、全部平行剧情线/修订分支，以及可选章节的历史快照清单。',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceRoot: { type: 'string', description: '工作区根目录路径' },
        chapterId: { type: 'string', description: '可选：同时列出该章节 ID 的快照列表' },
      },
      required: ['workspaceRoot'],
    },
  },
  {
    name: 'novel_update_entry_state',
    description:
      '最小化更新人物、设定或学术概念词条的 Frontmatter 状态字段，并可追加演进/考据履历（不破坏原注释）。',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceRoot: { type: 'string', description: '工作区根目录路径' },
        entryKey: { type: 'string', description: '词条 ID 或名称' },
        updates: {
          type: 'object',
          additionalProperties: { type: 'string' },
          description: '要更新的标量键值映射',
        },
        historyNote: { type: 'string', description: '可选：追加到词条末尾的一行修订/演进记录' },
      },
      required: ['workspaceRoot', 'entryKey', 'updates'],
    },
  },
]

function loadForeshadowingItems(rootDir: string) {
  const file = path.join(rootDir, 'plots', 'foreshadowing.yaml')
  if (!fs.existsSync(file)) return []
  try {
    return parseForeshadowingLedger(fs.readFileSync(file, 'utf8'), 'plots/foreshadowing.yaml').items
  } catch {
    return []
  }
}

function resolveChapter(rootDir: string, chapterPathOrId: string) {
  const chapters = loadWorkspaceChapters(rootDir).map(chapterForAssistant)
  // Only resolve manuscript chapters. A path into a local task record is never a chapter.
  const candidate = normalizeBookPath(chapterPathOrId)
  const exact = chapters.find(c => c.sourcePath === candidate)
  const matches = exact ? [exact] : chapters.filter(
    (c) =>
      c.id.toLowerCase() === chapterPathOrId.toLowerCase() ||
      c.title === chapterPathOrId ||
      c.sourcePath === chapterPathOrId.replace(/\\/g, '/'),
  )
  if (matches.length > 1) throw new Error('找到多个同名章节，请使用书稿内的相对路径。')
  const found = matches[0]
  if (!found?.sourcePath) {
    throw new Error(`未找到章节「${chapterPathOrId}」`)
  }
  const absPath = path.join(rootDir, ...found.sourcePath.split('/'))
  const raw = fs.readFileSync(absPath, 'utf8')
  return { chapter: found, raw, absPath, allChapters: chapters }
}

function executeTool(name: string, args: Record<string, unknown>): unknown {
  if (typeof args.workspaceRoot !== 'string' || !path.isAbsolute(args.workspaceRoot))
    throw new Error('请指定书稿文件夹的绝对路径。')
  const rawWorkspaceRoot = path.resolve(args.workspaceRoot)
  if (!fs.existsSync(rawWorkspaceRoot)) {
    throw new Error(`工作区目录不存在：${rawWorkspaceRoot}`)
  }
  const rootDir = resolveMcpBookRoot(rawWorkspaceRoot, {
    allowNonBook: name === 'novel_init_project',
    taskId: typeof args.taskId === 'string' ? args.taskId : undefined,
    chapterPath:
      typeof args.chapterPath === 'string'
        ? args.chapterPath
        : typeof args.chapterId === 'string'
          ? args.chapterId
          : undefined,
  })

  // Tools consume book-relative paths even when the caller opened the parent bookshelf.
  if (typeof args.chapterPath === 'string') {
    const raw = args.chapterPath.trim().replaceAll('\\', '/')
    const prefix = path.relative(rawWorkspaceRoot, rootDir).split(path.sep).join('/')
    const absolute = path.isAbsolute(raw) ? raw
      : prefix && (process.platform === 'win32' ? raw.toLowerCase().startsWith(prefix.toLowerCase() + '/') : raw.startsWith(prefix + '/'))
        ? path.resolve(rawWorkspaceRoot, raw)
        : path.resolve(rootDir, raw)
    const relative = path.relative(rootDir, absolute)
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      throw new Error('章节路径不属于当前书稿，请核对书名和章节。')
    }
    args = { ...args, chapterPath: relative.split(path.sep).join('/') }
  }

  const emitHeartbeat = name !== 'novel_init_project'
  if (emitHeartbeat) writeAgentActivity(rootDir, { status: 'thinking', tool: name })
  try {
    return runTool(name, args, rootDir)
  } finally {
    if (emitHeartbeat) writeAgentActivity(rootDir, { status: 'idle', tool: name })
  }
}

function runTool(name: string, args: Record<string, unknown>, rootDir: string): unknown {
  const field = (key: string) => {
    const value = args[key]
    if (typeof value !== 'string' || !value.trim()) throw new Error('请补全操作所需的书稿信息。')
    return value.trim()
  }
  switch (name) {
    case 'novel_trace_evidence': {
      const branch=storyBranch(rootDir)
      if (!branch || !Number.isSafeInteger(args.line) || typeof args.line!=='number' || args.line<0 ||
        Object.keys(args).some(k=>!['workspaceRoot','line','selectionText','chapterPath','direction','perspective'].includes(k)) ||
        (args.direction!==undefined && args.direction!=='before' && args.direction!=='after') ||
        (args.perspective!==undefined && args.perspective!=='reader' && args.perspective!=='character')) {
        throw Error('请核对本书剧情线、段落和回查方向。')
      }
      const {chapter,allChapters}=resolveChapter(rootDir,field('chapterPath'))
      const {line}=args
      const paragraph=chapter.paragraphs[line]??''
      const text=args.selectionText??paragraph
      if (!chapter.sourcePath || typeof text!=='string'|| !text.trim() || !paragraph.includes(text) ||
        paragraph.indexOf(text)!==paragraph.lastIndexOf(text)) throw Error('这处原文无法唯一定位，请补多几个字。')
      const chapters=loadWorkspaceChapters(rootDir)
      const entries=loadWorkspaceEntries(rootDir)
      const index=new EvidenceIndex({chapters,entries,branch})
      const start=paragraph.indexOf(text)
      const target=index.focus({source:chapter.sourcePath,line,start,end:start+text.length})
      if (target.text!==text || storyBranch(rootDir)!==branch) throw Error('原文有变，请重新核对。')
      const after=args.direction==='after', reader=args.perspective==='reader'
      const hits=index.search(target,{after,reader})
      const research=analyzeResearchClaims(chapter,entries,{currentBranch:branch,allChapters})
        .filter(f=>f.line===line && f.start<target.end && f.end>target.start).slice(0,12)
      return {target,scope:after?'作者回查后文，不能用于续写':reader?'仅按读者已读顺序':'同时按叙事顺序与故事时间',
        passages:hits.map(({passage,reason})=>({...passage,reason})),
        sources:after?[]:index.references(target),research,
        questions:after||reader?[]:potentialConflict(target,hits),
        note:'线索只说明原文位置。请核对主语、获取途径、上游前提、否定、别解与反证，给出最小待核短语，保留有依据的部分。未找到不代表不存在。'}
    }
    case 'novel_get_active_writing_context': {
      const active = readActiveWritingContext(rootDir)
      if (!active || active.branch !== storyBranch(rootDir)) {
        return {
          found: false,
          message:
            '当前尚无活动写作上下文，请先在墨枢编辑器中选中段落并点击助手入口，或直接调用 novel_get_writing_context。',
        }
      }
      // Deliver the frozen ticket only. Reassembling here would restore unchecked materials.
      const task = active.taskId && readRevisionTaskRecord(rootDir, active.taskId)
      if (task && ((task.channel !== undefined && task.channel !== 'host') || task.status === 'withdrawn' || task.status === 'completed')) return { found: false }
      if (!task && active.taskId && /^[0-9a-f-]{36}$/.test(active.taskId)) return { found: false }
      if (!task) {
        // Earlier versions could publish a selection without creating a task.
        const ch = loadWorkspaceChapters(rootDir).find(c => c.sourcePath === active.chapterPath)
        if (!ch || ch.paragraphs[active.line]?.slice(active.fromOffset, active.toOffset) !== active.selectionText ||
            selectionTouchesNote(ch.paragraphs, active.line, active.fromOffset, active.toOffset)) return { found: false }
        return {
          found: true, activeContext: active,
          contextPack: { markdown: active.selectionText, totalTokens: estimateTokens(active.selectionText) },
        }
      }
      if (selectionTouchesNote(task.baseParagraphs, task.line, task.fromOffset, task.toOffset))
        return { found: false }
      if (task.branch !== active.branch || task.sourcePath !== active.chapterPath ||
          task.id !== active.taskId || task.selectionText !== active.selectionText ||
          task.line !== active.line || task.fromOffset !== active.fromOffset || task.toOffset !== active.toOffset ||
          (active.taskPath !== undefined && task.taskPath !== active.taskPath)) return { found: false }
      const markdown = readPublishedTicket(rootDir, task.id, task.ticketDigest)
      if (!markdown) return { found:false }
      return {
        found: true,
        activeContext: active,
        contextPack: { markdown, totalTokens: estimateTokens(markdown) },
      }
    }
    case 'novel_query_character_at_time': {
      const { chapter, allChapters } = resolveChapter(rootDir, field('chapterPath'))
      const foreshadowingItems = loadForeshadowingItems(rootDir)
      const branch =
        typeof args.branch === 'string' && args.branch.trim()
          ? args.branch.trim()
          : storyBranch(rootDir)
      const entries = loadWorkspaceEntries(rootDir).filter(e => isBranchCompatible(e.branch, branch))
      const rawQuery = field('entryKey')
      const matcher = createEntryMatcher(entries)
      let matches = matcher.resolveAllKeys(rawQuery)
      if (matches.length === 0) {
        const q = rawQuery.toLowerCase()
        matches = entries
          .map((e, i) => ({ e, i }))
          .filter(({ e }) =>
            [e.id, e.name, e.originalTerm, ...(e.aliases ?? [])]
              .filter((s): s is string => Boolean(s))
              .some((s) => s.toLowerCase().includes(q)),
          )
          .map(({ i }) => i)
      }
      if (matches.length === 0) {
        return { found: false, message: `未找到与「${rawQuery}」匹配的人物或词条` }
      }
      if (matches.length > 1) return {
        found: false, ambiguous: true,
        candidates: matches.map(i => {
          const { name, id, sourcePath } = entries[i]
          return { name, id, sourcePath }
        }),
      }
      const target = entries[matches[0]]
      const snapshot = resolveEntityAtPoint({
        entry: target,
        chapter,
        allChapters,
        currentBranch: branch,
        foreshadowingItems,
        allEntries: entries,
      })
      return {
        found: true,
        ambiguous: false,
        timelineDiagnostics: lintChapterTimeline(chapter, { allChapters, entries: [target], currentBranch: branch })
          .filter(d => d.id.startsWith('timeline-future-'))
          .map(d => ({ line: d.line, title: d.title.split(' · ')[0] })),
        snapshot: { ...snapshot, unverifiedEvents: [] },
      }
    }
    case 'novel_check_revision_task':
      return checkRevisionTask(rootDir, field('taskId'), field('chapterPath'))
    case 'novel_submit_revision_result': {
      const taskId = field('taskId')
      const chapterPath = field('chapterPath')
      const targetTask = readRevisionTaskRecord(rootDir, taskId)
      if (targetTask?.channel === 'background') return { ok: false, message: '未找到可交回的订阅工单。' }
      if (args.revisedParagraphs !== undefined && (!Array.isArray(args.revisedParagraphs) ||
          args.revisedParagraphs.some(item => typeof item !== 'string'))) return {ok:false,message:'请核对段落格式。'}
      let revisedParagraphs = Array.isArray(args.revisedParagraphs)
        ? args.revisedParagraphs.filter((item): item is string => typeof item === 'string')
        : undefined
      const revisedText = typeof args.revisedText === 'string' ? args.revisedText : undefined
      if (args.replacement !== undefined) {
        const task = readRevisionTaskRecord(rootDir,taskId)
        if (!task || typeof args.replacement !== 'string' || revisedParagraphs || args.revisedText !== undefined)
          return {ok:false,message:'请只提交所选范围的替换文字。'}
        const result = applyImportedTaskResult(task.baseParagraphs,task,args.replacement)
        if (!result.ok) return result
        revisedParagraphs = result.paragraphs
      }
      const proposals = Array.isArray(args.proposals)
        ? args.proposals
            .filter(
              (p): p is { from: string; to: string; why: string } =>
                isRecord(p) &&
                typeof p.from === 'string' &&
                typeof p.to === 'string' &&
                typeof p.why === 'string',
            )
            .map((p) => ({ from: p.from, to: p.to, why: p.why }))
        : undefined
      const summary = typeof args.summary === 'string' ? args.summary.trim() : undefined
      const {record: _private, ...receipt} = recordRevisionTaskResult(rootDir, {
        taskId,
        chapterPath,
        resultParagraphs: revisedParagraphs,
        resultRaw: revisedText,
        proposals,
        resultNote: summary,
        receiptSource: 'mcp',
      })
      return receipt
    }
    case 'novel_init_project':
      return initNovelProject(rootDir, field('title'), args.example === true)
    case 'novel_create_branch':
    case 'novel_switch_branch': {
      if (!isGitRepo(rootDir)) throw new Error('请在书稿版本仓库的根目录操作。')
      if (name === 'novel_create_branch')
        return createParallelBranch(
          rootDir,
          field('slug'),
          field('displayName'),
          typeof args.description === 'string' ? args.description : undefined,
        )
      return switchParallelBranch(rootDir, field('branch'))
    }
    case 'novel_get_writing_context': {
      const { chapter, allChapters } = resolveChapter(rootDir, String(args.chapterPath ?? ''))
      const entries = loadWorkspaceEntries(rootDir)
      const branch=storyBranch(rootDir)
      if (args.branch!==undefined && args.branch!==branch) throw Error('写作材料只能取自当前剧情线。')
      const selectionText=typeof args.selectionText==='string'?args.selectionText:undefined
      const leads=findWritingLeads({chapter,allChapters,entries,currentBranch:branch,selectionText})
      const line=selectionText?chapter.paragraphs.findIndex(t=>t.includes(selectionText)):-1
      const start=line>=0?chapter.paragraphs[line].indexOf(selectionText!):-1
      const pack = assembleContextPack({
        chapter,
        allChapters,
        entries,
        foreshadowingItems: loadForeshadowingItems(rootDir),
        currentBranch: branch,
        styleGuide: loadStyleGuide(rootDir),
        selectionText,
        selection:leads.length&&selectionText&&chapter.sourcePath?{trace:{
          target:{source:chapter.sourcePath,line,start,end:start+selectionText.length},
          passages:leads.map(h=>evidencePosition(h.passage)),
        }}:undefined,
        budgetTokens: typeof args.budgetTokens === 'number' ? args.budgetTokens : 6000,
      })
      if(storyBranch(rootDir)!==branch) throw Error('剧情线已变化，请重新查找。')
      return pack
    }
    case 'novel_search_passages': {
      const query = field('query')
      let chapters = loadWorkspaceChapters(rootDir)
      if (args.upToChapter !== undefined) {
        const cap = typeof args.upToChapter === 'string' ? normalizeBookPath(args.upToChapter.trim()) : ''
        const exact = chapters.findIndex(c => c.sourcePath === cap)
        const candidates = exact >= 0 ? [exact] : chapters.flatMap((c, i) =>
          cap && (c.id.toLowerCase() === cap.toLowerCase() || c.title === cap) ? [i] : [])
        if (candidates.length !== 1) throw new Error('无法唯一确定检索截止章，请填写书稿内的章节相对路径。')
        chapters = chapters.slice(0, candidates[0] + 1)
      }
      const offset = typeof args.offset === 'number' && Number.isFinite(args.offset) ? Math.max(0, Math.floor(args.offset)) : 0
      const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.max(1, Math.min(100, Math.floor(args.limit))) : 50
      const reading = beginReading(
        { chapters, tasks: [], branch: storyBranch(rootDir) ?? 'main' },
        { action: 'find', query, offset, limit },
        'mcp-search',
      )
      if (reading.result.status !== 'ready') return { total: 0, offset, truncated: false, passages: [] }
      const { total, truncated, passages } = reading.result
      return { total: total ?? passages.length, offset, truncated, passages }
    }
    case 'novel_check_data_drift': {
      const chapters = loadWorkspaceChapters(rootDir).map(chapterForAssistant)
      const branch = storyBranch(rootDir)
      const entries = loadWorkspaceEntries(rootDir).filter(entry => isBranchCompatible(entry.branch, branch))
      const filterFile = typeof args.filterFile === 'string' ? normalizeBookPath(args.filterFile.trim()) : undefined
      if (args.filterFile !== undefined && !filterFile) throw new Error('请填写要核对的数据文件相对路径。')
      const model = buildDataWorkbenchModel({
        bookTitle: path.basename(rootDir),
        entries,
        chapters,
        filterFile,
      })
      const plan = planBoundDataUpdates(chapters, entries)
      const inScope = ({file}: {file:string}) =>
        !filterFile || normalizeBookPath(file).toLowerCase() === filterFile.toLowerCase()
      return {
        model, updates: plan.updates.filter(inScope), excluded: plan.excluded.filter(inScope),
        missingDependencies: plan.missingDependencies.filter(inScope),
      }
    }
    case 'novel_query_entity':
    case 'novel_query_entry': {
      const rawQuery = String(args.query ?? '').trim()
      const q = rawQuery.toLowerCase()
      const branch = storyBranch(rootDir)
      const entries = loadWorkspaceEntries(rootDir).filter(e => isBranchCompatible(e.branch, branch))
      const matcher = createEntryMatcher(entries)
      let matches = matcher.resolveAllKeys(rawQuery)
      if (matches.length === 0 && q) {
        matches = entries
          .map((e, i) => ({ e, i }))
          .filter(({ e }) =>
            [e.id, e.name, e.originalTerm, ...(e.aliases ?? [])]
              .filter((s): s is string => Boolean(s))
              .some((s) => s.toLowerCase().includes(q)),
          )
          .map(({ i }) => i)
      }
      if (matches.length === 0) {
        return { found: false, message: `未找到与「${args.query}」匹配的词条` }
      }
      if (matches.length !== 1) return {
        found:false, ambiguous:matches.length > 1,
        candidates:matches.map(i => {
          const {id,name,kind,sourcePath} = entries[i]
          return {id,name,kind,sourcePath}
        }),
      }
      const primaryIdx = matches[0]
      // Build excerpts only after removing notes. A truncated excerpt may start inside a comment.
      const index = new BookIndex()
      index.setEntries(entries)
      for (const chapter of loadWorkspaceChapters(rootDir)) {
        if (chapter.sourcePath) index.upsertChapter(chapter.sourcePath, chapterForAssistant(chapter))
      }
      const report = index.findReferences(primaryIdx)
      return {
        found: true, ambiguous:false,
        entry: entries[primaryIdx],
        logicChain: report.logicChain,
        references: report.groups,
      }
    }
    case 'novel_lint_chapter': {
      const { chapter, allChapters } = resolveChapter(rootDir, String(args.chapterPath ?? ''))
      const branch = storyBranch(rootDir)
      const entries = loadWorkspaceEntries(rootDir).filter((e) => isBranchCompatible(e.branch, branch))
      const foreshadowingItems = loadForeshadowingItems(rootDir)
      const diagnostics = [
        ...lintChapter(chapter, entries, loadLexiconConfig(rootDir)).filter((d) => d.kind !== 'note'),
        ...lintChapterTimeline(chapter, { allChapters, entries, foreshadowingItems, currentBranch: branch }),
      ]
      const stats = computeWordStats(chapter.paragraphs)
      return { chapterId: chapter.id, title: chapter.title, stats, diagnostics }
    }
    case 'novel_chinese_diff': {
      const { chapter, absPath, raw } = resolveChapter(rootDir, String(args.chapterPath ?? ''))
      let baseRaw: string | null = null
      let baseLabel = '基线版本'
      if (typeof args.snapshotRef === 'string' && args.snapshotRef) {
        baseRaw = readSnapshotContent(rootDir, args.snapshotRef)
        baseLabel = args.snapshotRef
      } else if (typeof args.compareBranch === 'string' && args.compareBranch) {
        baseRaw = readFileAtBranch(rootDir, args.compareBranch, absPath)
        baseLabel = args.compareBranch
      } else {
        const latest = listChapterSnapshots(rootDir, chapter.id, chapterScope(rootDir, chapter.sourcePath!))[0]
        if (latest) {
          baseRaw = readSnapshotContent(rootDir, latest.ref)
          baseLabel = latest.label
        }
      }
      if (baseRaw === null) {
        throw new Error('未找到可对比的目标分支或快照版本')
      }
      const baseChapter = chapterFromText(baseRaw, chapter.id)
      return computeProseDiff(chapter.id, publicParagraphs(baseChapter.paragraphs),
        publicParagraphs(chapterFromText(raw, chapter.id).paragraphs), {
        baseLabel,
        targetLabel: '当前稿',
      })
    }
    case 'novel_save_snapshot': {
      const { chapter, raw } = resolveChapter(rootDir, String(args.chapterPath ?? ''))
      const kind = args.kind === 'pre-ai' ? 'pre-ai' : 'manual'
      return saveChapterSnapshot(rootDir, chapter.id, raw, kind, undefined, chapterScope(rootDir, chapter.sourcePath!))
    }
    case 'novel_list_branches': {
      const scopedSnapshots = (key: string) => {
        const { chapter } = resolveChapter(rootDir, key)
        return listChapterSnapshots(rootDir, chapter.id, chapterScope(rootDir, chapter.sourcePath!))
      }
      const branches = listBranches(rootDir)
      const snapshots =
        typeof args.chapterId === 'string' && args.chapterId.trim()
          ? scopedSnapshots(args.chapterId.trim())
          : []
      return { branches, snapshots }
    }
    case 'novel_update_entity_state':
    case 'novel_update_entry_state': {
      const updates: Record<string, string> = {}
      if (isRecord(args.updates)) {
        for (const [k, v] of Object.entries(args.updates)) {
          if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
            updates[k] = String(v)
          }
        }
      }
      return updateEntityFileState(
        rootDir,
        String(args.entryKey ?? ''),
        updates,
        typeof args.historyNote === 'string' ? args.historyNote : undefined,
      )
    }
    default:
      throw new Error(`未知工具：${name}`)
  }
}

let useContentLengthFraming = false

function sendMessage(payload: Record<string, unknown>) {
  const json = JSON.stringify(payload)
  if (useContentLengthFraming) {
    const byteLen = Buffer.byteLength(json, 'utf8')
    process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`)
  } else {
    process.stdout.write(json + '\n')
  }
}

function handleRpcMessage(rawText: string) {
  let msg: JsonRpcRequest
  try {
    msg = JSON.parse(rawText) as JsonRpcRequest
  } catch {
    return
  }
  if (!msg || typeof msg.method !== 'string') return

  // Notifications have no `id` and expect no response
  if (msg.id === undefined) return

  switch (msg.method) {
    case 'initialize':
      sendMessage({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'novelcraft-mcp', version: '0.9.0' },
        },
      })
      return
    case 'ping':
      sendMessage({ jsonrpc: '2.0', id: msg.id, result: {} })
      return
    case 'tools/list':
      sendMessage({ jsonrpc: '2.0', id: msg.id, result: { tools: TOOLS } })
      return
    case 'tools/call': {
      const params = isRecord(msg.params) ? msg.params : {}
      const toolName = typeof params.name === 'string' ? params.name : ''
      const toolArgs = isRecord(params.arguments) ? params.arguments : {}
      try {
        const output = executeTool(toolName, toolArgs)
        sendMessage({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(output, (_key, value: unknown) =>
              typeof value === 'string' ? withoutAuthorNotes(value) : value, 2) }],
          },
        })
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : '执行失败'
        sendMessage({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            isError: true,
            content: [{ type: 'text', text: errMsg }],
          },
        })
      }
      return
    }
    default:
      sendMessage({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32601, message: `Method not found: ${msg.method}` },
      })
  }
}

// Dual-framing Stdio reader supporting standard MCP newline-delimited JSON and Content-Length headers
let buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0)
process.stdin.on('data', (chunk: Buffer) => {
  buffer = Buffer.concat([buffer, chunk])
  while (buffer.length > 0) {
    const headerMatch = buffer
      .toString('utf8', 0, Math.min(buffer.length, 64))
      .match(/^Content-Length:\s*(\d+)\r?\n\r?\n/i)
    if (headerMatch) {
      useContentLengthFraming = true
      const headerBytes = Buffer.byteLength(headerMatch[0], 'utf8')
      const bodyBytes = Number(headerMatch[1])
      if (buffer.length < headerBytes + bodyBytes) break
      const body = buffer.toString('utf8', headerBytes, headerBytes + bodyBytes)
      buffer = buffer.subarray(headerBytes + bodyBytes)
      handleRpcMessage(body)
      continue
    }
    const nlIdx = buffer.indexOf(0x0a)
    if (nlIdx < 0) break
    const line = buffer.toString('utf8', 0, nlIdx).trim()
    buffer = buffer.subarray(nlIdx + 1)
    if (line) handleRpcMessage(line)
  }
})
