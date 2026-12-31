export type ChapterCommandIcon =
  | 'checklist'
  | 'listTree'
  | 'penLine'
  | 'flag'
  | 'search'
  | 'pencilLine'
  | 'scanText'
  | 'formula'
  | 'arrowLeft'
  | 'arrowUpRight'
  | 'undo'
  | 'difference'
  | 'history'
  | 'download'
  | 'source'
  | 'outline'
  | 'data'
  | 'doc'

export type ChapterCommandId =
  | 'newTask'
  | 'chapterTasks'
  | 'addNote'
  | 'registerForeshadowing'
  | 'find'
  | 'readBook'
  | 'traceEvidence'
  | 'editMeta'
  | 'smartFormat'
  | 'insertFormula'
  | 'restoreDismissed'
  | 'returnOrigin'
  | 'gotoDefinition'
  | 'findReferences'
  | 'renameEntity'
  | 'undoRename'
  | 'parallel'
  | 'snapshot'
  | 'export'
  | 'source'
  | 'openOutline'
  | 'openLedger'
  | 'openDataWorkbench'
  | 'openBookshelf'
  | 'openSetup'
  | 'openTickets'
  | 'createCard'
  | 'restoreViews'

export type ChapterCommandItem = {
  id: ChapterCommandId
  label: string
  icon: ChapterCommandIcon
  shortcut?: string
  disabled?: boolean
}

export type ChapterCommandGroup = {
  id: 'selection' | 'edit' | 'navigation' | 'version' | 'book'
  title: string
  items: ChapterCommandItem[]
}

export type ChapterCommandMenuInput = {
  mode: 'write' | 'review' | 'parallel' | 'source'
  native: boolean
  reviewing: boolean
  conflict: boolean
  pendingTasks: number
  dismissedCount: number
  hasReturnOrigin: boolean
  canReadBook?: boolean
  canRename: boolean
  canUndoRename: boolean
  canRegisterForeshadowing: boolean
  hasParallelSources: boolean
  canTakeSnapshot: boolean
  canOpenOutline: boolean
  canOpenLedger: boolean
  canOpenDataWorkbench: boolean
  canOpenBookshelf: boolean
  canSetup?: boolean
  canTickets?: boolean
  canCreateCard?: boolean
  canRestoreViews?: boolean
}

export function buildChapterCommandGroups(input: ChapterCommandMenuInput): ChapterCommandGroup[] {
  const isWrite = input.mode === 'write'
  const isWriteOrReview = input.mode === 'write' || input.mode === 'review'

  const groups: ChapterCommandGroup[] = [
    {
      id: 'selection',
      title: '选段与改稿',
      items: [
        ...(isWriteOrReview
          ? [
              {
                id: 'newTask' as const,
                label: '新建改稿任务…',
                icon: 'checklist' as const,
                shortcut: !input.native ? 'Ctrl K' : undefined,
              },
              {
                id: 'chapterTasks' as const,
                label: '本章改稿任务',
                icon: 'listTree' as const,
                shortcut: input.pendingTasks > 0 ? `${input.pendingTasks} 份待审` : undefined,
              },
            ]
          : []),
        ...(isWrite
          ? [
              {
                id: 'addNote' as const,
                label: '插入页边批注',
                icon: 'penLine' as const,
                shortcut: 'Ctrl Alt M',
              },
              ...(input.canRegisterForeshadowing
                ? [
                    {
                      id: 'registerForeshadowing' as const,
                      label: '登记伏笔…',
                      icon: 'flag' as const,
                    },
                  ]
                : []),
            ]
          : []),
      ],
    },
    {
      id: 'edit',
      title: '本章编辑',
      items: [
        ...(isWrite
          ? [
              {
                id: 'find' as const,
                label: '查找与替换',
                icon: 'search' as const,
                shortcut: 'Ctrl F',
              },
            ]
          : []),
        {
          id: 'editMeta',
          label: '修改标题与提要',
          icon: 'pencilLine',
          disabled: input.reviewing || input.conflict,
        },
        ...(isWrite
          ? [
              {
                id: 'smartFormat' as const,
                label: '规整中文标点与空格',
                icon: 'scanText' as const,
              },
              {
                id: 'insertFormula' as const,
                label: '插入公式',
                icon: 'formula' as const,
                shortcut: 'Alt M',
              },
            ]
          : []),
        ...(input.dismissedCount > 0
          ? [
              {
                id: 'restoreDismissed' as const,
                label: '恢复已搁置提示',
                icon: 'penLine' as const,
              },
            ]
          : []),
      ],
    },
    {
      id: 'navigation',
      title: '词条与导航',
      items: [
        ...(isWrite && input.canReadBook
          ? [{ id: 'traceEvidence' as const, label: '查依据与后文影响', icon: 'scanText' as const },
              { id: 'readBook' as const, label: '查本书', icon: 'search' as const }]
          : []),
        ...(input.hasReturnOrigin
          ? [
              {
                id: 'returnOrigin' as const,
                label: '返回原选区',
                icon: 'arrowLeft' as const,
              },
            ]
          : []),
        ...(isWrite
          ? [
              {
                id: 'gotoDefinition' as const,
                label: '跳转到词条定义',
                icon: 'arrowUpRight' as const,
                shortcut: 'F12',
              },
              {
                id: 'findReferences' as const,
                label: '反查全书引用',
                icon: 'search' as const,
                shortcut: 'Shift F12',
              },
              ...(input.canRename
                ? [
                    {
                      id: 'renameEntity' as const,
                      label: '全书改名预览',
                      icon: 'pencilLine' as const,
                      shortcut: 'F2',
                    },
                  ]
                : []),
            ]
          : []),
        ...(input.canUndoRename
          ? [
              {
                id: 'undoRename' as const,
                label: '撤销上次改名',
                icon: 'undo' as const,
              },
            ]
          : []),
      ],
    },
    {
      id: 'version',
      title: '版本与导出',
      items: [
        ...(input.hasParallelSources && input.mode !== 'parallel'
          ? [
              {
                id: 'parallel' as const,
                label: '平行对照',
                icon: 'difference' as const,
              },
            ]
          : []),
        ...(input.canTakeSnapshot
          ? [
              {
                id: 'snapshot' as const,
                label: '保存本章快照',
                icon: 'history' as const,
              },
            ]
          : []),
        {
          id: 'export',
          label: '导出本章',
          icon: 'download',
        },
        ...(input.native
          ? [
              {
                id: 'source' as const,
                label: '打开本章源码',
                icon: 'source' as const,
                disabled: input.conflict,
              },
            ]
          : []),
      ],
    },
    {
      id: 'book',
      title: '全书工具',
      items: [
        ...(input.canOpenOutline
          ? [
              {
                id: 'openOutline' as const,
                label: '全书大纲编排',
                icon: 'outline' as const,
              },
            ]
          : []),
        ...(input.canOpenLedger
          ? [
              {
                id: 'openLedger' as const,
                label: '伏笔与假设台账',
                icon: 'flag' as const,
              },
            ]
          : []),
        ...(input.canOpenDataWorkbench
          ? [
              {
                id: 'openDataWorkbench' as const,
                label: '实验数据工作台',
                icon: 'data' as const,
              },
            ]
          : []),
        ...(input.canCreateCard ? [{ id: 'createCard', label: '新建设定或原典卡…', icon: 'penLine' } as const] : []),
        ...(input.canTickets ? [{ id: 'openTickets', label: '本书后台工单', icon: 'checklist' } as const] : []),
        ...(input.canRestoreViews ? [{ id: 'restoreViews', label: '显示书稿侧栏', icon: 'listTree' } as const] : []),
        ...(input.canSetup ? [{ id: 'openSetup', label: '写作设置与引导', icon: 'pencilLine' } as const] : []),
        ...(input.canOpenBookshelf
          ? [
              {
                id: 'openBookshelf' as const,
                label: '墨枢书架管理台',
                icon: 'doc' as const,
              },
            ]
          : []),
      ],
    },
  ]

  return groups.filter((group) => group.items.length > 0)
}
