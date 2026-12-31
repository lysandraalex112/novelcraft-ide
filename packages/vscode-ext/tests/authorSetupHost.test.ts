import { afterEach, expect, test } from 'bun:test'
import type { ExtensionContext } from 'vscode'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { hostState, makeFakeUri, installSharedVscodeMock } from './vscodeMock'
import { isSetupState, newAuthorDefaults } from '../../shared/authorProfile'
import { isViewEvent } from '../../shared/protocol'
import { readAuthorProfile, localProfileDirectory } from '../src/authorStorage'
import { isRecord } from '../../core/src/types'

const temp: string[] = []
const disposables: Array<{ dispose(): void }> = []
function folder() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '作者设置-'))
  temp.push(dir)
  return dir
}
afterEach(() => {
  for (const d of disposables.splice(0)) d.dispose()
  hostState.openDialogHandler = hostState.inputBoxHandler = hostState.shownPicker = undefined
  hostState.workspaceFolders = []
  for (const dir of temp.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

async function boot(root?: string) {
  installSharedVscodeMock()
  const ext = hostState.extModule ??= await import('../src/extension')
  hostState.createdPanels.length = 0
  hostState.workspaceFolders = root ? [{ uri: makeFakeUri(root), name: path.basename(root) }] : []
  hostState.tabGroups = [{ tabs: [] }]
  const state = new Map<string, unknown>()
  const secret = new Map<string, string>()
  let reads = 0
  const store = { get: (k: string) => state.get(k), update: async (k: string, v: unknown) => { state.set(k, v) } }
  const dir = folder()
  fs.mkdirSync(path.join(dir, 'dist'))
  fs.writeFileSync(path.join(dir, 'dist', 'editor.html'), '<head></head><div id="root"></div><script type="module"></script>')
  const ctx = {
    extensionUri: makeFakeUri(dir), extensionPath: dir, globalStorageUri: { scheme: 'vscode-userdata', fsPath: dir },
    subscriptions: disposables, workspaceState: store, globalState: store,
    secrets: {
      store: async (k: string, v: string) => { secret.set(k, v) },
      get: async (k: string) => { reads++; return secret.get(k) },
      delete: async (k: string) => { secret.delete(k) },
    },
  }
  const start = async () => {
    ext.activate(ctx as unknown as ExtensionContext)
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  await start()
  return { dir, start, secret, state, reads: () => reads,
    run: (id: string) => hostState.registeredCommands.get('novelcraft.' + id)!() }
}

test('仅新用户空窗直接进入引导，关闭与略过均可重新进入，保持单例', async () => {
  hostState.executedCommands.length = 0
  const { dir, start, run } = await boot()
  expect(readAuthorProfile(dir).profile.defaults.layout).toBe('focus')
  for (const key of ['closeSidebar','closeAuxiliaryBar','closePanel']) {
    expect(hostState.executedCommands.filter(c => c.cmd === 'workbench.action.' + key)).toHaveLength(1)
  }
  const { firstRunChoice } = await import('../src/authorSetup')
  const first = { local: true, book: false, workspace: false, openFile: false, seen: false, used: false }
  expect(firstRunChoice(first)).toBe('open')
  for (const extra of [{ book: true }, { local: false }, { seen: true }, { used: true }]) {
    expect(firstRunChoice({ ...first, ...extra })).toBe('leave')
  }
  expect(firstRunChoice({ ...first, openFile: true })).toBe('invite')
  const p = hostState.createdPanels[0]
  expect(p.webview.html).toContain('data-surface="setup"')
  expect(p.webview.html).toContain("default-src 'none'")
  await run('setup')
  expect(hostState.createdPanels.length).toBe(1)
  p.dispose()
  expect(hostState.executedCommands.some(c => c.cmd === 'workbench.action.focusSideBar')).toBe(true)
  await start()
  expect(hostState.createdPanels.length).toBe(1)
  await run('setup')
  await hostState.createdPanels.at(-1)?.messageHandler?.({ type: 'setupSkip' })
  expect(readAuthorProfile(dir).saved).toBe(false)
  expect(hostState.shownPicker).toBeUndefined()
})

test('反重力欢迎页交接只补收一次，手动重开引导和后续收窄都尊重手动布局', async () => {
  installSharedVscodeMock()
  const { env } = await import('vscode')
  const previous = Object.getOwnPropertyDescriptor(env, 'appName')
  Object.defineProperty(env, 'appName', { configurable: true, value: 'Antigravity IDE' })
  try {
    hostState.executedCommands.length = 0
    const { run } = await boot()
    const count = () => hostState.executedCommands.filter(c => c.cmd === 'workbench.action.closeAuxiliaryBar').length
    const first = hostState.createdPanels[0]
    expect(count()).toBe(1)
    expect(isViewEvent({ type: 'setupNarrowed', extra: true })).toBe(false)
    await first.messageHandler?.({ type: 'setupNarrowed' })
    await first.messageHandler?.({ type: 'setupNarrowed' })
    expect(count()).toBe(2)
    first.dispose()
    await run('setup')
    const manual = count()
    await hostState.createdPanels.at(-1)?.messageHandler?.({ type: 'setupNarrowed' })
    expect(count()).toBe(manual)
  } finally {
    if (previous) Object.defineProperty(env, 'appName', previous)
    else Reflect.deleteProperty(env, 'appName')
  }
})

test('宿主引导只承认原生选择的位置，保存后复用书架并优先新建，未确认不落书', async () => {
  const { dir, run } = await boot()
  const shelf = folder()
  const p = hostState.createdPanels[0]
  await p.messageHandler?.({ type: 'ready' })
  const msg = p.posted[0]
  expect(isRecord(msg) && isSetupState(msg.state)).toBe(true)
  const save = { type: 'setupSave', revision: 'initial', defaults: newAuthorDefaults('research'), bookshelf: true }
  expect(isViewEvent({ type: 'openSetup', apiKey: 'pretend' })).toBe(false)
  await p.messageHandler?.({ ...save, paths: { shelf } })
  expect(readAuthorProfile(dir).saved).toBe(false)
  hostState.openDialogHandler = async () => [makeFakeUri(shelf)]
  await p.messageHandler?.({ type: 'setupLocation', key: 'shelf', clear: false })
  hostState.openDialogHandler = async () => undefined
  await p.messageHandler?.({ type: 'setupLocation', key: 'shelf', clear: false })
  await p.messageHandler?.(save)
  expect(readAuthorProfile(dir).profile.paths.shelf).toBe(shelf)
  expect(readAuthorProfile(dir).profile.defaults.template).toBe('academic')
  expect(hostState.shownPicker?.items[0].action).toBe('init')
  expect(hostState.shownPicker?.items.some(i => i.action === 'setup')).toBe(true)
  expect(fs.readdirSync(shelf)).toEqual([])
  await run('setup')
  const reopened = hostState.createdPanels.at(-1)!
  await reopened.messageHandler?.(save)
  expect(JSON.stringify(reopened.posted)).toContain('已更新')
})

test('DeepSeek Flash 密钥限宿主密码框与 SecretStorage，设置页看不到密钥或接口配置', async () => {
  const { dir, secret, state, run } = await boot()
  const marker = 'synthetic-password-only'
  hostState.inputBoxHandler = async opts => {
    expect(isRecord(opts) && opts.password).toBe(true)
    return marker
  }
  await run('configureFlash')
  const p = hostState.createdPanels[0]
  await p.messageHandler?.({ type: 'ready' })
  expect(secret.size).toBe(1)
  expect(JSON.parse(secret.get('novelcraft.manualModel.connection.v2')!)).toEqual({
    url: 'https://api.deepseek.com/chat/completions', model: 'deepseek-flash', key: marker,
  })
  expect(JSON.stringify([...state.entries()])).not.toContain('api.deepseek.com')
  expect(JSON.stringify([...state.entries()])).not.toContain(marker)
  expect(JSON.stringify(p.posted)).not.toContain(marker)
  expect(JSON.stringify(p.posted)).not.toContain('api.deepseek.com')
  expect(readAuthorProfile(dir).saved).toBe(false)
  await run('disableManualModel')
  expect(secret.size).toBe(0)
})

test('普通项目的 sources 目录不会触发写稿、建库或主动抢占编辑页', async () => {
  const root = folder()
  const src = path.join(root, '库', 'sources')
  fs.mkdirSync(src, { recursive: true })
  fs.writeFileSync(path.join(src, 'README.md'), 'unrelated')
  const { reads } = await boot(root)
  expect(reads()).toBe(0)
  expect(hostState.createdPanels).toHaveLength(0)
  expect(fs.readdirSync(root)).toEqual(['库'])
})

test('两端真实桌面宿主的 vscode-userdata 是本机路径，远程和相对路径保持禁用', () => {
  const dir = folder()
  for (const scheme of ['file', 'vscode-userdata']) {
    const local = { scheme, fsPath: dir }
    expect(localProfileDirectory(local)).toBe(dir)
    expect(localProfileDirectory(local, 'ssh-remote')).toBeUndefined()
    expect(localProfileDirectory({ ...local, authority: 'remote' })).toBeUndefined()
    expect(localProfileDirectory({ ...local, fsPath: 'relative' })).toBeUndefined()
  }
  expect(localProfileDirectory({ scheme: 'custom', fsPath: dir })).toBeUndefined()
})

test('后台只接受预览字段，拒绝额外材料和混合授权', () => {
  const selection = {
    includeStyleGuide:true, includePrevTail:false, includeRecentSummaries:false, selectedEntryKeys:[],
    selectedForeshadowingIds:[], evidence:{source:'chapters/01.md',line:0},
  }
  const materials = { selection, markdown:'可核对的材料' }
  const job = {
    type:'handoffAssistant', background:'subscription', requestId:1, version:2, markdown:'预览',
    instruction:'校对',selectionText:'原文',openSidebar:false, copy:false, line:0,fromOffset:0,toOffset:2,materials,
  }
  expect(isViewEvent(job)).toBe(true)
  expect(isViewEvent({...job,background:'custom'})).toBe(true)
  for (const addition of [
    {openSidebar:true},{copy:true},{custom:true},{instruction:'  '},{materials:undefined},{selectionText:'跨\n段'},
    {materials:{...materials,extra:'其他字段'}},
    {materials:{...materials,selection:{...selection,extra:'其他字段'}}},
    {materials:{...materials,selection:{...selection,evidence:{...selection.evidence,extra:1}}}},
  ]) expect(isViewEvent({...job,...addition})).toBe(false)
})

test('V5 原生选择散稿、取消、改稿重扫、明示书柜和离线回退，不在原件目录内写入', async () => {
  const { dir, run } = await boot()
  await run('importExisting')
  const p = hostState.createdPanels.at(-1)!
  const send = async (request: unknown) => {
    await p.messageHandler?.(request)
    const msg = p.posted.at(-1)
    if (!isRecord(msg) || !isSetupState(msg.state)) throw new Error('缺少有效引导状态。')
    return msg.state
  }
  const src = folder(), shelf = folder()
  const original = path.join(src, '第一章.md')
  fs.writeFileSync(original, '　　「江帆落尽。」\r\n')
  const ready = await send({ type: 'ready' })
  expect(ready.openImport).toBeGreaterThan(0)
  expect(ready.profile.defaults.persona).toBe('light')
  const defaults = { ...ready.profile.defaults, channel: 'offline', autoGitCommitOnSnapshot: false }
  const choose = (target: string, name?: string) => {
    hostState.openDialogHandler = async () => name ? [makeFakeUri(name)] : undefined
    return send({ type: 'browsePath', target, scholar: false })
  }
  const preview = (await choose('importFolder', src)).importResult!.preview
  expect(preview.habits.chapters).toBe(1)
  expect(JSON.stringify(preview)).not.toContain(src)
  expect(JSON.stringify(preview)).not.toContain('江帆落尽')
  expect((await choose('importFiles')).importResult!.preview).toEqual(preview)
  const confirm = { type: 'importConfirm', revision: 'initial', defaults, title: '雨夜', previewId: preview.id,
    choices: { onlyProse: false, skeleton: false, followHabits: true, bgExtractWorld: true, bgAuditLoreDrift: false, overrides: [] } }
  await send(confirm)
  expect(readAuthorProfile(dir).saved).toBe(false)
  expect(JSON.stringify(p.posted.at(-1))).toContain('书柜')
  await choose('shelf', src)
  await send(confirm)
  expect(fs.readdirSync(src)).toEqual(['第一章.md'])
  await choose('shelf', shelf)
  fs.appendFileSync(original, '　　「灯火阑珊。」\r\n')
  await send(confirm)
  expect(readAuthorProfile(dir).saved).toBe(false)
  expect(fs.readdirSync(shelf)).toEqual([])
  const after = await send({ type: 'importInspect', scholar: false })
  await p.messageHandler?.({ ...confirm, previewId: after.importResult!.preview.id })
  const saved = readAuthorProfile(dir).profile
  expect(saved.defaults.onboardingCompleted).toBe(true)
  expect(saved.defaults.paper.indent).toBe(true)
  expect(saved.paths.shelf).toBe(shelf)
  const root = path.join(shelf, '雨夜')
  expect(fs.existsSync(path.join(root, 'world', '角色小卡.md'))).toBe(true)
  expect(fs.existsSync(path.join(root, 'plots', 'outline.md'))).toBe(true)
  expect(fs.existsSync(path.join(root, '.novel', 'drafts'))).toBe(false)
  expect(fs.readFileSync(path.join(root, 'chapters/vol-01/ch-0001.md'), 'utf8').endsWith(fs.readFileSync(original, 'utf8'))).toBe(true)
  expect(fs.readdirSync(src)).toEqual(['第一章.md'])
})

test('V5 新书不能回落到默认目录，选择酒馆卡只写入最终新书，白纸方案不附送角色骨架', async () => {
  const { dir } = await boot()
  const p = hostState.createdPanels[0]
  const shelf = folder(), assets = folder()
  const card = path.join(assets, '夏织.json')
  fs.writeFileSync(card, JSON.stringify({ name: '夏织', description: '喜欢下雨天。' }))
  await p.messageHandler?.({ type: 'ready' })
  const ready = p.posted.at(-1)
  if (!isRecord(ready) || !isSetupState(ready.state)) throw new Error()
  const create = { type: 'setupCreateBook', revision: 'initial', title: '花影', tavernId: '',
    defaults: { ...ready.state.profile.defaults, lightCardMode: 'blank', autoGitCommitOnSnapshot: false } }
  await p.messageHandler?.(create)
  expect(readAuthorProfile(dir).saved).toBe(false)
  hostState.openDialogHandler = async () => [makeFakeUri(shelf)]
  await p.messageHandler?.({ type: 'browsePath', target: 'shelf' })
  hostState.openDialogHandler = async () => [makeFakeUri(card)]
  await p.messageHandler?.({ type: 'browsePath', target: 'tavern' })
  const preview = p.posted.at(-1)
  if (!isRecord(preview) || !isSetupState(preview.state)) throw new Error()
  const tavernId = preview.state.tavernSelection!.id
  await p.messageHandler?.(create)
  expect(fs.readdirSync(shelf)).toEqual([])
  await p.messageHandler?.({ ...create, tavernId })
  expect(fs.readdirSync(path.join(shelf, '花影', 'world'))).toEqual(['夏织.md'])
  expect(fs.existsSync(path.join(shelf, '花影', 'entities'))).toBe(false)
})

test('本机检查可从引导开启和关闭，设置停留时切换剧情线不会改动新线的开关', async () => {
  const root = folder(), shelf = folder()
  fs.writeFileSync(path.join(root, 'book.yaml'), 'title: 试稿\nkind: novel\n')
  fs.mkdirSync(path.join(root, 'chapters'))
  fs.mkdirSync(path.join(root, '.git'))
  fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  const { state, run } = await boot(root)
  const { proofSetting } = await import('../src/backgroundBook')
  const setting = proofSetting(root, 'main')
  async function save(enable: boolean, change?: () => void) {
    await run('setup')
    const p = hostState.createdPanels.at(-1)!
    hostState.openDialogHandler = async () => [makeFakeUri(shelf)]
    await p.messageHandler?.({ type: 'browsePath', target: 'shelf' })
    const event = p.posted.at(-1)
    if (!isRecord(event) || !isSetupState(event.state)) throw new Error('缺少引导状态')
    const { profile, localCheck } = event.state
    expect(event.state.hasBook).toBe(true)
    change?.()
    await p.messageHandler?.({
      type: 'setupSave', revision: profile.revision, bookshelf: false,
      defaults: { ...profile.defaults, enableBookChecks: enable, silentTrigger: enable ? 'pause' : 'manual' },
    })
    if (p.posted.at(-1) !== event) {
      const update = p.posted.at(-1)
      if (isRecord(update) && update.notice) throw new Error(String(update.notice))
    }
    return localCheck
  }
  expect(await save(true)).toBe(false)
  expect(state.get(setting)).toBe(true)
  expect(await save(false)).toBe(true)
  expect(state.get(setting)).toBeUndefined()
  await save(true, () => {
    fs.writeFileSync(path.join(root, '.git', 'HEAD'), 'ref: refs/heads/other\n')
  })
  expect(state.get(setting)).toBeUndefined()
  expect(state.get(proofSetting(root, 'other'))).toBeUndefined()
})
