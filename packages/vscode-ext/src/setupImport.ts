import fs from 'node:fs'
import path from 'node:path'
import * as vscode from 'vscode'
import { isBookRootDir } from '../../core/src/bookshelf'
import { resemblesCredential } from '../../core/src/authorPrivacy'
import { inspectImportSource, readImportSource } from '../../core/src/importInspector'
import { resolveImportPlan } from '../../core/src/importPlan'
import { checkImportTarget, type ConfirmedMigrationPlan } from '../../core/src/projectMigration'
import type { AuthorPaths } from '../../shared/authorProfile'
import { isImportInspectResult, type BrowseTarget, type ImportConfirmRequest, type ImportInspectResult, type ImportSetupState } from '../../shared/importProtocol'
import { storagePresets } from './authorStorage'

const titles: Record<BrowseTarget, string> = {
  openBook: '打开已有书稿文件夹', shelf: '选择书柜目录', simulator: '选择仿真程序', exchange: '选择实验结果目录',
  importFolder: '选择小说文件夹', importFiles: '选择 TXT / MD', tavern: '导入酒馆角色卡',
}

export function browseOptions(target: BrowseTarget, previous?: string): vscode.OpenDialogOptions {
  const file = target === 'simulator' || target === 'importFiles' || target === 'tavern'
  const filters: Record<string, string[]> | undefined = target === 'importFiles'
    ? { 文稿: ['txt', 'md', 'markdown'] } : target === 'tavern' ? { 酒馆角色卡: ['png', 'json'] }
    : target === 'simulator' && process.platform === 'win32' ? { 应用程序: ['exe'] } : undefined
  return {
    title: titles[target], openLabel: titles[target],
    defaultUri: previous && fs.existsSync(previous) ? vscode.Uri.file(previous) : undefined,
    canSelectFiles: file, canSelectFolders: !file,
    canSelectMany: target === 'importFiles' || target === 'tavern', filters,
  }
}

function selectedLocal(uri: vscode.Uri, options: vscode.OpenDialogOptions) {
  if (uri.scheme !== 'file' || uri.authority || !path.isAbsolute(uri.fsPath) ||
    /^[\\/]{2}/.test(uri.fsPath) || /[\x00-\x1f]/.test(uri.fsPath) || resemblesCredential(uri.fsPath) || uri.fsPath.length > 2048)
    throw new Error('请选择本机可用的位置。')
  const file = path.resolve(uri.fsPath)
  const stat = fs.lstatSync(file)
  if (options.canSelectFiles ? !stat.isFile() : !stat.isDirectory()) throw new Error('请选取本机的普通文件或文件夹，避开链接。')
  if (options.filters && !Object.values(options.filters).flat().includes(path.extname(file).slice(1).toLowerCase()))
    throw new Error('文件类型不符，请按窗口提示选择。')
  return file
}

export function setupImport(paths: AuthorPaths) {
  // Handles and source paths are scoped to this setup panel and never round-trip via the view.
  const presets = storagePresets()
  let source: string[] = []
  let tavern: string[] = []
  let selection: ImportSetupState['tavernSelection']
  let result: ImportInspectResult | undefined
  let route = 0
  function scan(files: string[], scholar: boolean, extra = tavern) {
    const preview = inspectImportSource(files, { scholar, extraTavern: extra })
    const inspected = { preview, scholar }
    if (!isImportInspectResult(inspected)) throw new Error('这组文稿无法预览，请检查文件名和归类。')
    result = inspected
    source = files
  }
  function cards(files: string[]) {
    const { preview, documents } = readImportSource(files)
    const items = documents.flatMap(d => d.tavern ?? [])
    if (documents.length !== files.length || !items.length || items.length > 61 ||
      documents.some(d => !d.tavern)) throw new Error('请选择有效的酒馆角色卡或世界书，单次至多 61 张卡。')
    return { id: preview.id, name: files.length === 1 ? path.basename(files[0]) : files.length + ' 份文件', items }
  }
  return {
    enter() { route++ },
    state(): ImportSetupState {
      return {
        platform: process.platform === 'win32' || process.platform === 'darwin' ? process.platform : 'linux',
        storagePresets: presets, importResult: result, tavernSelection: selection, openImport: route,
      }
    },
    choose(id: string) {
      const preset = presets.find(o => o.id === id)
      if (!preset) throw new Error('这个位置已不可用，请重新选择书柜。')
      paths.shelf = preset.path
    },
    inspect(scholar: boolean) {
      if (!source.length) throw new Error('请先选择小说文件夹或文稿。')
      scan(source, scholar)
    },
    clearTavern() {
      if (result) scan(source, result.scholar, [])
      tavern = []
      selection = undefined
    },
    forNewBook(id?: string) {
      if (!tavern.length && !id) return []
      const checked = cards(tavern)
      if (!id || id !== checked.id || id !== selection?.id) throw new Error('角色卡已变化，请重新选择。')
      return checked.items
    },
    async browse(target: BrowseTarget, scholar: boolean, active: () => boolean) {
      const field = target === 'shelf' || target === 'exchange' || target === 'simulator' ? target : undefined
      const options = browseOptions(target, field && paths[field])
      const picked = await vscode.window.showOpenDialog(options)
      if (!active() || !picked?.length) return
      if (!options.canSelectMany && picked.length > 1) throw new Error('请只选一个位置。')
      const local = picked.map(uri => selectedLocal(uri, options))
      if (field) paths[field] = local[0]
      else if (target === 'tavern') {
        const { id, name, items } = cards(local)
        if (result) scan(source, scholar, local)
        tavern = local
        selection = { id, name, count: items.length }
      } else if (target === 'openBook' && isBookRootDir(local[0])) {
        return local[0]
      } else {
        scan(local, scholar)
        if (target === 'openBook') route++
      }
    },
    confirm(raw: ImportConfirmRequest): ConfirmedMigrationPlan {
      if (!paths.shelf) throw new Error('请选择书柜，原稿将留在原处。')
      const scholar = raw.defaults.persona === 'scholar' || raw.defaults.creativeMode === 'hybrid'
      if (!result || raw.previewId !== result.preview.id || scholar !== result.scholar) throw new Error('请按当前写作方式重新检查文稿。')
      const plan = resolveImportPlan(result.preview, raw.choices.overrides)
      if (!plan.habits.chapters) throw new Error('请至少保留一份正文。')
      if (raw.choices.bgAuditLoreDrift && !plan.hasWorld && !plan.files.some(f => f.kind === 'outline'))
        throw new Error('核对需要旧设定或大纲，请检查文件归类。')
      const roots = source.filter(file => fs.lstatSync(file).isDirectory()).map(file => fs.realpathSync(file))
      checkImportTarget(paths.shelf, raw.title.trim(), roots)
      return {
        sourcePath: source, extraTavern: tavern, scholar, previewId: result.preview.id,
        shelf: paths.shelf, title: raw.title.trim(), choices: raw.choices,
        initializeHistory: raw.defaults.autoGitCommitOnSnapshot,
      }
    },
  }
}
