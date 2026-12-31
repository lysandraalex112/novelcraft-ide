import { isSetupRequest, personaDefaults, type AuthorProfile, type IdeThemeOption, type SetupState } from '../../../shared/authorProfile'
import type { SetupBridge } from './hostBridge'

const MOCK_IDE_THEMES: IdeThemeOption[] = [
  { id: 'Default Dark Modern', label: '默认深色 Modern', kind: 'dark', bg: '#1f1f1f', fg: '#cccccc', side: '#181818', accent: '#0078d4' },
  { id: 'Tokyo Night', label: 'Tokyo Night（夜色）', kind: 'dark', bg: '#1a1b26', fg: '#c0caf5', side: '#16161e', accent: '#7aa2f7' },
  { id: 'Monokai', label: 'Monokai（经典暖暗）', kind: 'dark', bg: '#272822', fg: '#f8f8f2', side: '#1e1f1c', accent: '#a6e22e' },
  { id: 'Solarized Dark', label: 'Solarized 深色', kind: 'dark', bg: '#002b36', fg: '#839496', side: '#073642', accent: '#268bd2' },
  { id: 'Default Light Modern', label: '默认浅色 Modern', kind: 'light', bg: '#ffffff', fg: '#3b3b3b', side: '#f8f8f8', accent: '#005fb8' },
  { id: 'Quiet Light', label: 'Quiet Light（柔白）', kind: 'light', bg: '#f5f5f5', fg: '#333333', side: '#ededf5', accent: '#4b69c6' },
  { id: 'Solarized Light', label: 'Solarized 浅色', kind: 'light', bg: '#fdf6e3', fg: '#586e75', side: '#eee8d5', accent: '#268bd2' },
  { id: 'Default High Contrast', label: '高对比深色', kind: 'hc', bg: '#000000', fg: '#ffffff', side: '#000000', accent: '#0090ff' },
]

import { summarizeProse, type ImportFilePreview, type ImportKind } from '../../../core/src/importPlan'

function mockDisks(platform: NonNullable<SetupState['platform']>) {
  return platform === 'win32' ? [
    { id: 'disk-d', label: 'D 盘 · 独立数据盘', path: 'D:\\墨枢书柜' },
    { id: 'documents', label: '个人文稿', path: 'C:\\Users\\作者\\Documents\\墨枢书柜' },
  ] : platform === 'darwin' ? [
    { id: 'documents', label: 'Mac 文稿', path: '/Users/作者/Documents/墨枢书柜' },
    { id: 'volume-0', label: '外置卷 · 远山', path: '/Volumes/远山/墨枢书柜' },
  ] : [{ id: 'documents', label: '个人文稿', path: '/home/作者/Documents/墨枢书柜' }]
}

function mockScan(scene: 'A' | 'B', scholar = false, withCard = false) {
  const files: ImportFilePreview[] = []
  const add = (name: string, kind: ImportKind, words: number, chapters = 1, supplement = false) => {
    files.push({
      name, supplement, id: (files.length + 1).toString(16).padStart(64, '0'), kind,
      encoding: kind === 'tavern' ? 'png' : 'utf-8', cards: kind === 'tavern' ? 1 : 0,
      counts: { words, chapters, corner: scene === 'A' ? 68 : 0, curly: scene === 'B' ? 102 : 0, indented: 20, paragraphs: 30 },
      choices: kind === 'tavern' ? ['tavern','skip'] : ['chapters','world','outline',...(scholar ? ['sources' as const] : []),'skip'],
    })
  }
  if (scene === 'A') add('请借我雨伞42章.txt', 'chapters', 128400, 42)
  else {
    for (let i = 1; i <= 68; i++) add('正文/第' + i + '章.md', 'chapters', 2980 + i)
    add('人物设定表.md', 'world', 2860)
    add('墨归.png', 'tavern', 0, 0)
    add('第一卷大纲.txt', 'outline', 1210)
  }
  if (withCard) add('夏织.png', 'tavern', 0, 0, true)
  const title = scene === 'A' ? '请借我雨伞' : '旧城书信'
  return { scholar, preview: {
    name: scene === 'A' ? files[0].name : title + ' · 旧稿目录', title, files, skipped: 0,
    sourceId: scene.toLowerCase().repeat(64),
    id: (scene.toLowerCase() + Number(scholar) + Number(withCard)).padEnd(64, '0'),
    habits: summarizeProse(files.filter(f => f.kind === 'chapters').map(f => f.counts)),
  } }
}

// Session-only sample. Never ask for credentials or local files in the browser.
export function mockSetup(
  render: (bridge?: SetupBridge, notice?: string) => void,
  apply: (profile: AuthorProfile, shelf: boolean) => void,
) {
  const state: SetupState = {
    saved: false,
    hasBook: true,
    subscription: true,
    modelStatus: '自配接口未启用',
    localCheck: false,
    ideThemes: MOCK_IDE_THEMES,
    activeIdeTheme: 'Default Dark Modern',
    mock: true, platform: 'win32', storagePresets: mockDisks('win32'),
    pendingTicketCount: 0,
    profile: { schema: 1, revision: 'initial', defaults: personaDefaults('light'), paths: { shelf: '', simulator: '', exchange: '' } },
  }
  const paths = { shelf: 'D:\\作品\\墨枢书柜', simulator: 'D:\\实验室\\模拟程序.exe', exchange: 'D:\\实验室\\输出' }
  let revision = 0
  return function open() {
    const draft = structuredClone(state)
    let scene: 'A' | 'B' = 'A'
    const scan = (scholar = draft.profile.defaults.persona === 'scholar') => {
      draft.importResult = mockScan(scene, scholar, !!draft.tavernSelection)
    }
    const update = (notice?: string) => {
      const bridge: SetupBridge = {
        state: structuredClone(draft),
        native: false,
        send(request) {
          if (!isSetupRequest(request)) { update('请检查选项，示例中请勿填写真实密钥。'); return }
          switch (request.type) {
            case 'setupPreviewIdeTheme':
              draft.activeIdeTheme = request.themeId
              update('浏览器预览已切换样机配色，真实 IDE 中将同步切换外框。')
              return
            case 'setupConfigureProvider':
              draft.modelStatus = '已模拟配置服务商（未读取密钥）'
              draft.connectionTest = undefined
              state.modelStatus = draft.modelStatus
              update('预览仅模拟配置，不会保存密钥。')
              return
            case 'mockPlatform':
              draft.platform = request.platform
              draft.storagePresets = mockDisks(request.platform)
              draft.profile.paths.shelf = ''
              update()
              return
            case 'mockImport':
              scene = request.scene
              scan(draft.importResult?.scholar)
              update()
              return
            case 'chooseStorage':
              draft.profile.paths.shelf = draft.storagePresets?.find(p => p.id === request.id)?.path ?? ''
              update()
              return
            case 'browsePath': {
              const t = request.target
              if (t === 'importFolder' || t === 'importFiles') {
                scene = t === 'importFiles' ? 'A' : 'B'
                scan(request.scholar)
              } else if (t === 'tavern') {
                draft.tavernSelection = { id: 'a'.repeat(64), name: '夏织.png', count: 1 }
                if (draft.importResult) scan(request.scholar)
              } else if (t === 'openBook') { update('模拟打开已有书稿，不读取本机文件。'); return }
              else draft.profile.paths[t] = draft.platform === 'win32' ? paths[t] : t === 'shelf'
                ? (draft.platform === 'darwin' ? '/Volumes/远山/作品' : '/home/作者/作品') : t === 'simulator' ? '/usr/bin/python3' : '/Users/作者/结果'
              update()
              return
            }
            case 'clearTavern':
              draft.tavernSelection = undefined
              if (draft.importResult) scan(draft.importResult.scholar)
              update()
              return
            case 'importInspect': scan(request.scholar); update(); return
            case 'importConfirm':
            case 'setupCreateBook':
            case 'setupSave':
              if (!draft.profile.paths.shelf) { update('请选择书柜。'); return }
              if (request.type === 'importConfirm' && request.previewId !== draft.importResult?.preview.id) {
                update('请重新核对原稿。'); return
              }
              draft.saved = true
              draft.localCheck = request.defaults.enableBookChecks
              draft.profile.defaults = structuredClone(request.defaults)
              draft.profile.revision = (++revision).toString(16).padStart(32, '0')
              draft.activeIdeTheme = request.defaults.ideTheme || draft.activeIdeTheme
              delete draft.importResult
              delete draft.tavernSelection
              Object.assign(state, draft)
              render()
              apply(state.profile, request.type === 'setupSave' && request.bookshelf)
              return
            case 'setupSkip':
              render()
              return
            case 'setupLocation':
              draft.profile.paths[request.key] = request.clear ? '' : paths[request.key]
              update('预览使用示例位置，不会读写本机文件。')
              return
            case 'setupAction': {
              switch (request.action) {
                case 'disable':
                  draft.modelStatus = '自配接口未启用'
                  draft.connectionTest = undefined
                  break
                case 'configureFlash':
                case 'configure':
                case 'environment':
                  draft.modelStatus = '已模拟启用，未读取密钥'
                  draft.connectionTest = undefined
                  break
                case 'testModel':
                  draft.connectionTest = { ok: true, message: '模拟连接成功（0.4 秒）· 预览环境未发起真实请求' }
                  update(draft.connectionTest.message)
                  return
                case 'importTavern':
                  update('预览不读取本地文件，真实 IDE 支持导入 Chara V2 JSON/PNG 与世界书。')
                  return
                case 'tickets':
                  draft.localCheck = !draft.localCheck
                  state.localCheck = draft.localCheck
                  update('已切换示例书的本机校对状态。')
                  return
                default:
                  update('此操作需要 IDE 中的真实书稿或本机程序。')
                  return
              }
              state.modelStatus = draft.modelStatus
              update('预览仅模拟接口状态，不会发起请求。')
            }
          }
        },
      }
      render(bridge, notice)
    }
    update()
  }
}
