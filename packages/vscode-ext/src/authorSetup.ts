import fs from 'node:fs'
import * as vscode from 'vscode'
import { isViewEvent, type HostEvent } from '../../shared/protocol'
import { personaDefaults, type AuthorDefaults, type AuthorPaths, type AuthorProfile, type SetupState } from '../../shared/authorProfile'
import { stageExistingBook } from '../../core/src/projectMigration'
import type { TavernImportedCard } from '../../core/src/tavernImport'
import type { ApprovedBootstrap, BootstrapMode } from './importBootstrap'
import { setupImport } from './setupImport'
import { resemblesCredential } from '../../core/src/authorPrivacy'
import { modelProviderPresets } from '../../shared/authorPresets'
import { bookDestination, validBookName } from '../../core/src/bookStarter'
import { manualModel } from '../../core/src/manualModel'
import { readIdeSettings } from './configSync'
import { readAuthorProfile, saveAuthorProfile } from './authorStorage'
import { discoverInstalledIdeThemes, getCurrentIdeTheme, setIdeTheme } from './hostThemes'

type SetupOptions = {
  html(): Promise<string>
  storage?: string
  shelf(): string | undefined
  status(): Pick<SetupState, 'hasBook' | 'subscription' | 'modelStatus' | 'localCheck' | 'pendingTicketCount'>
  currentProofKey(): string | undefined
  apply(profile: AuthorProfile, options: { openBook: true } | { openBook: false; proofKey?: string }): Promise<void>
  switchBook(): Promise<void>
  bookTreeVisible(): boolean
  emptyWindow(): boolean
  openExisting(root: string): Promise<void>
  approveImport(stage: string, mode: BootstrapMode, defaults: AuthorDefaults, signal: AbortSignal): Promise<ApprovedBootstrap | 'cancel' | 'local' | 'fallback'>
  openImported(root: string, profile: AuthorProfile, approval?: ApprovedBootstrap): Promise<void>
  createBook(title: string, profile: AuthorProfile, includeBrief: boolean, tavernCards?: TavernImportedCard[]): Promise<{ ok: boolean; message?: string }>
  configureModel(cfg: NonNullable<ReturnType<typeof manualModel>>): Promise<boolean>
  testModel(signal: AbortSignal): Promise<{ ok: boolean; message: string }>
  seen(): Thenable<void>
}

const actionCommand = {
  configure: 'novelcraft.configureManualModel',
  configureFlash: 'novelcraft.configureFlash',
  environment: 'novelcraft.useEnvironmentModel',
  disable: 'novelcraft.disableManualModel',
  tickets: 'novelcraft.backgroundTasks',
  card: 'novelcraft.createCard',
  importResult: 'novelcraft.importExperimentResult',
  importTavern: 'novelcraft.importTavernAsset',
} as const

export function setupEntry(options: SetupOptions) {
  let current: vscode.WebviewPanel | undefined
  const { window, workspace, commands, Uri } = vscode
  let showImport: (() => void) | undefined
  return async (startup = false, importRoute = false) => {
    if (current) { current.reveal(); if (importRoute) showImport?.(); return }
    if (!options.storage || workspace.isTrusted === false || vscode.env?.remoteName) {
      void window.showInformationMessage('请在受信任的本地窗口打开写作设置。')
      return
    }
    const empty = options.emptyWindow()
    // Never apply a book-specific switch to a different story or branch behind the panel.
    const proofKey = options.currentProofKey()
    const hadBookTree = options.bookTreeVisible()
    const fold = empty || hadBookTree
    const panel = window.createWebviewPanel(
      'novelcraft.setup', '写作设置与引导', vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] },
    )
    current = panel
    const lifetime = new AbortController()
    let busy = false
    let savedThisSession = false
    let lastTest: { ok: boolean; message: string } | undefined
    let initialShelf = options.shelf()
    const ideThemes = discoverInstalledIdeThemes()
    let snap = readAuthorProfile(options.storage, initialShelf)
    if (!snap.saved && !snap.readOnly) snap.profile.defaults = personaDefaults('light')
    if (!snap.readOnly) snap.profile = readIdeSettings(snap.profile)
    // Antigravity opens its assistant when its own welcome overlay dismisses.
    let pendingWelcome = startup && empty && !snap.saved && /antigravity/i.test(vscode.env?.appName ?? '')
    const paths: AuthorPaths = { ...snap.profile.paths, shelf: initialShelf ?? snap.profile.paths.shelf }
    const importing = setupImport(paths)
    if (importRoute) importing.enter()
    const active = () => current === panel && !lifetime.signal.aborted && workspace.isTrusted !== false
    const refresh = (notice?: string) => {
      if (current !== panel) return
      const event: HostEvent = {
        type: 'setupState',
        notice,
        state: {
          ...snap,
          ...options.status(),
          ideThemes,
          activeIdeTheme: getCurrentIdeTheme(),
          ...importing.state(),
          connectionTest: lastTest,
          profile: { ...snap.profile, paths },
        },
      }
      void panel.webview.postMessage(event)
    }

    showImport = () => { importing.enter(); refresh() }

    const saveAndApply = async (revision: string, defaults: AuthorDefaults) => {
      if (snap.readOnly) { refresh(snap.readOnly); return undefined }
      if (initialShelf !== options.shelf()) { refresh('书柜位置已改变，请保留修改并重新打开设置。'); return undefined }
      if (defaults.ideTheme && !ideThemes.some(theme => theme.id === defaults.ideTheme)) {
        refresh('所选主题不可用，请重新选择。')
        return
      }
      const nextDefaults: AuthorDefaults = {
        ...defaults,
        onboardingCompleted: true,
        ideTheme: defaults.ideTheme || getCurrentIdeTheme(),
      }
      const result = saveAuthorProfile(options.storage, revision, nextDefaults, paths)
      if (!result.ok) { refresh(result.message); return undefined }
      snap = { ...snap, saved: true, profile: result.profile }
      savedThisSession = true
      if (nextDefaults.ideTheme && nextDefaults.ideTheme !== getCurrentIdeTheme()) {
        if (!await setIdeTheme(nextDefaults.ideTheme)) {
          void window.showWarningMessage('已保存写作设置，宿主未能切换配色。请从外观设置中选择可用主题。')
        }
      }
      return result.profile
    }

    const messages = panel.webview.onDidReceiveMessage(async (raw: unknown) => {
      if (current !== panel) return
      if (!isViewEvent(raw)) { refresh('设置未保存。请检查内容，密钥只在宿主密码框填写。'); return }
      if (raw.type === 'ready') { refresh(); return }
      if (raw.type === 'setupNarrowed') {
        if (!pendingWelcome) return
        pendingWelcome = false
        if (panel.active && !busy && !workspace.workspaceFolders?.length) {
          try { await commands.executeCommand('workbench.action.closeAuxiliaryBar') } catch { /* optional */ }
        }
        return
      }
      pendingWelcome = false
      if (busy || workspace.isTrusted === false) return
      busy = true
      try {
        switch (raw.type) {
          case 'setupSkip':
            panel.dispose()
            break
          case 'setupPreviewIdeTheme': {
            refresh('主题仅在本页预览，保存后生效。')
            break
          }
          case 'setupConfigureProvider': {
            const preset = modelProviderPresets.find(p => p.id === raw.presetId)
            if (!preset) { refresh('未识别的服务商预设。'); return }
            if (preset.id === 'custom') {
              await commands.executeCommand('novelcraft.configureManualModel')
              lastTest = undefined
              refresh()
              return
            }
            const model = preset.model || (await window.showInputBox({
              title: '配置 ' + preset.label + ' · ' + new URL(preset.url).host,
              prompt: '填写你已开通的聊天补全模型名称。密钥在下一个密码框中输入。',
              validateInput: name => /^[\w./:-]{1,128}$/.test(name.trim()) ? undefined : '请检查服务商提供的模型名称。',
            }))?.trim()
            if (!model || current !== panel) { refresh(); return }
            if (resemblesCredential(model)) { refresh('模型名疑似包含密钥，请核对。'); return }
            const key = (await window.showInputBox({
              title: `配置 ${preset.label} · ${new URL(preset.url).host}（${model}）`,
              prompt: '密钥只保存在宿主的本机安全存储中，不写入书稿和设置文件。',
              password: true,
            }))?.trim()
            if (!key || current !== panel) { refresh(); return }
            const validated = manualModel({
              NOVELCRAFT_CHAT_URL: preset.url,
              NOVELCRAFT_MODEL: model,
              NOVELCRAFT_API_KEY: key,
            })
            if (!validated) { refresh('预设参数校验未通过，未保存。'); return }
            const ok = await options.configureModel(validated)
            lastTest = undefined
            refresh(ok ? `已保存 ${preset.label}（${model}），可点击「测试连接」验证。` : '未能保存密钥，请检查宿主安全存储。')
            break
          }
          case 'setupLocation':
          case 'browsePath': {
            if (raw.type === 'setupLocation' && raw.clear) paths[raw.key] = ''
            else {
              const existing = raw.type === 'setupLocation'
                ? await importing.browse(raw.key, false, active)
                : await importing.browse(raw.target, raw.scholar === true, active)
              if (existing && active()) {
                await options.openExisting(existing)
                if (active()) panel.dispose()
                return
              }
            }
            refresh()
            break
          }
          case 'importInspect':
            importing.inspect(raw.scholar)
            refresh()
            break
          case 'clearTavern':
            importing.clearTavern()
            refresh()
            break
          case 'chooseStorage':
            importing.choose(raw.id)
            refresh()
            break
          case 'importConfirm': {
            if (snap.readOnly || raw.revision !== snap.profile.revision || initialShelf !== options.shelf()) {
              refresh(snap.readOnly ?? '本机设置已更新，请重新打开引导。')
              return
            }
            const plan = importing.confirm(raw)
            const staged = stageExistingBook(plan)
            try {
              const mode = plan.choices.bgExtractWorld ? 'extract' : plan.choices.bgAuditLoreDrift ? 'audit' : undefined
              const answer = mode ? await options.approveImport(staged.stage, mode, raw.defaults, lifetime.signal) : 'local'
              if (!active()) return
              if (answer === 'cancel') { refresh('已取消，原稿和书柜未改动。'); return }
              const defaults = structuredClone(raw.defaults)
              if (plan.choices.followHabits) {
                defaults.paper.quoteStyle = staged.habits.quoteStyle ?? defaults.paper.quoteStyle
                defaults.paper.indent = staged.habits.indent ?? defaults.paper.indent
              }
              staged.checkTarget()
              const profile = await saveAndApply(raw.revision, defaults)
              if (!profile || !active()) return
              const book = staged.commit(answer === 'fallback')
              await options.apply(profile, { openBook: true })
              initialShelf = options.shelf()
              if (plan.initializeHistory && !book.history) void window.showWarningMessage('已迁入书稿，版本历史未能初始化。')
              if (active()) await options.openImported(book.root, profile, typeof answer === 'object' ? answer : undefined)
              if (active()) panel.dispose()
            } finally { staged.discard() }
            break
          }
          case 'setupAction': {
            if (raw.action === 'locateSimulator') {
              if (!paths.simulator || !fs.existsSync(paths.simulator)) { refresh('请先选择有效的仿真程序。'); return }
              await commands.executeCommand('revealFileInOS', Uri.file(paths.simulator))
            } else if (raw.action === 'testModel') {
              lastTest = await options.testModel(lifetime.signal)
              refresh(lastTest.message)
              return
            } else {
              if (raw.action === 'disable') {
                const accepted = await window.showWarningMessage('停用自配接口并移除本机保存的密钥？',
                  { modal: true, detail: '将取消本窗口尚未完成的自配请求。系统环境变量保持原样。' }, '停用并清除')
                if (accepted !== '停用并清除' || current !== panel) { refresh(); return }
                lastTest = undefined
              }
              if (['configure', 'configureFlash', 'environment'].includes(raw.action)) lastTest = undefined
              await commands.executeCommand(actionCommand[raw.action])
            }
            refresh()
            break
          }
          case 'setupCreateBook': {
            if (!paths.shelf) { refresh('请先选择书柜位置。'); return }
            const cards = importing.forNewBook(raw.tavernId)
            const title = raw.title.trim()
            if (!validBookName(title)) { refresh('请换一个可以用作文件夹名的书名。'); return }
            try { bookDestination(paths.shelf, title, true) }
            catch (error) {
              refresh(error instanceof Error && !('code' in error) ? error.message : '请检查书柜位置。')
              return
            }
            const profile = await saveAndApply(raw.revision, raw.defaults)
            if (!profile || current !== panel) return
            // Opening a folder may tear down this extension host immediately.
            await options.apply(profile, { openBook: true })
            initialShelf = options.shelf()
            if (current !== panel) return
            const created = await options.createBook(title, profile, raw.includeBrief !== false, raw.tavernId === undefined ? undefined : cards)
            if (!created.ok) {
              refresh(created.message ?? '未能创建新书，请检查书名和书柜路径。')
              return
            }
            if (current === panel) panel.dispose()
            break
          }
          case 'setupSave': {
            if (raw.bookshelf && !paths.shelf) { refresh('请先选择书柜位置。'); return }
            const profile = await saveAndApply(raw.revision, raw.defaults)
            if (!profile) return
            await options.apply(profile, { openBook: false, proofKey })
            if (current !== panel) return
            panel.dispose()
            if (raw.bookshelf) await options.switchBook()
            break
          }
          default: break
        }
      } catch (error) {
        const message = error instanceof Error && !('code' in error) && /^[\u4e00-\u9fff]/.test(error.message)
          && error.message.length < 140 && !resemblesCredential(error.message) ? error.message : '此次操作未完成，请检查本机位置或宿主权限。'
        if (current === panel) refresh(message)
        else void window.showWarningMessage('设置已保存。可用「切换或管理书稿」打开书架。')
      } finally {
        busy = false
      }
    })
    panel.onDidDispose(() => {
      if (current === panel) { current = undefined; showImport = undefined }
      lifetime.abort()
      messages.dispose()
      if (fold && !savedThisSession) {
        void commands.executeCommand(hadBookTree ? 'workbench.view.extension.novelcraft' : 'workbench.action.focusSideBar')
      }
    })
    try {
      if (fold) {
        for (const cmd of empty ? ['closeSidebar', 'closeAuxiliaryBar', 'closePanel'] : ['closeSidebar']) {
          if (current !== panel) return
          try { await commands.executeCommand('workbench.action.' + cmd) } catch { /* optional host action */ }
        }
      }
      const html = await options.html()
      if (current === panel) {
        panel.webview.html = html
        await options.seen()
      }
    } catch {
      panel.dispose()
      void window.showErrorMessage('未能打开写作设置，请检查墨枢安装是否完整。')
    }
  }
}

export function firstRunChoice(input: {
  local: boolean; seen: boolean; used: boolean; book: boolean; workspace: boolean; openFile: boolean
}): 'open' | 'invite' | 'leave' {
  if (!input.local || input.seen || input.used || input.book) return 'leave'
  return input.workspace || input.openFile ? 'invite' : 'open'
}
