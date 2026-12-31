import fs from 'node:fs'
import path from 'node:path'
import * as vscode from 'vscode'
import {
  cardKinds, createBookCard, importExperimentResult, parseTavernAsset, validBookName, isBookRootDir,
  storyBranch, toPosixRelativePath, writeImportedTavernCards, type CardKind,
} from '../../core/src/index'
import type { AuthorProfile } from '../../shared/authorProfile'

type Options = {
  active(): vscode.Uri | undefined
  profile(): AuthorProfile | undefined
  sync(root: string, rel: string): void
  openCard(uri: vscode.Uri): Promise<unknown>
  openData(root: vscode.Uri, rel: string): Promise<unknown>
}

export function bookTools(options: Options) {
  const { window, Uri } = vscode
  const current = () => {
    const root = options.active()
    if (!root || root.scheme !== 'file' || !isBookRootDir(root.fsPath) || vscode.workspace.isTrusted === false) {
      void window.showInformationMessage('请先打开本机书稿，再使用此功能。')
      return
    }
    const dir = root.fsPath
    const branch = storyBranch(dir)
    const unchanged = () => {
      if (options.active()?.fsPath === dir && storyBranch(dir) === branch && vscode.workspace.isTrusted !== false) return true
      void window.showWarningMessage('当前书稿或剧情线已改变，未写入。')
      return false
    }
    return { dir, root, unchanged }
  }
  const error = (e: unknown) => {
    void window.showWarningMessage(e instanceof Error && !('code' in e) && /^[\u4e00-\u9fa5]/.test(e.message)
      ? e.message : '未能写入，请检查名称、目标位置和文件权限。')
  }
  return {
    async card() {
      const target = current()
      if (!target) return
      const { dir, unchanged } = target
      const kind = await window.showQuickPick(
        (Object.keys(cardKinds) as CardKind[]).map(key => ({ label: cardKinds[key].title, key })),
        { title: `新建设定或原典卡 · ${path.basename(dir)}`, placeHolder: '选择卡片类型' })
      if (!kind) return
      const title = (await window.showInputBox({
        title: `新建${kind.label}卡 · ${path.basename(dir)}`,
        prompt: '卡名也用作文件名。创建后可在卡片中补充别名、起始章和详细内容。',
        validateInput: value => validBookName(value.trim()) ? undefined : '请填写可用的卡名，最多 100 个字符。',
      }))?.trim()
      if (!title || !unchanged()) return
      try {
        const file = createBookCard(dir, kind.key, title)
        options.sync(dir, toPosixRelativePath(dir, file))
        await options.openCard(Uri.file(file))
      } catch (e) { error(e) }
    },
    async result() {
      const target = current()
      if (!target) return
      const { root, dir, unchanged } = target
      const profile = options.profile()
      const location = profile?.paths.exchange
      const first = profile?.defaults.format ?? 'json'
      const formats = ['json', 'csv', 'yaml', 'yml'].sort((a, b) => Number(b === first) - Number(a === first))
      const picked = await window.showOpenDialog({
        title: `复制实验结果到《${path.basename(dir)}》`, openLabel: '选择结果',
        defaultUri: location && fs.existsSync(location) ? Uri.file(location) : undefined,
        canSelectFiles: true, canSelectFolders: false, canSelectMany: false,
        filters: { [first.toUpperCase() + ' 结果']: first === 'yaml' ? ['yaml', 'yml'] : [first], '全部支持的结果': formats },
      })
      const src = picked?.[0]
      if (src?.scheme !== 'file') return
      const ok = await window.showInformationMessage(`将「${path.basename(src.fsPath)}」导入当前书稿？`,
        { modal: true, detail: `原文件保留。完整副本将存入 ${path.basename(dir)}/results/，可进入版本历史。请确认其中没有密钥和私人资料。` },
        '导入副本')
      if (ok !== '导入副本' || !unchanged()) return
      try {
        const rel = toPosixRelativePath(dir, importExperimentResult(dir, src.fsPath))
        options.sync(dir, rel)
        await options.openData(root, rel)
      } catch (e) { error(e) }
    },
    async tavern() {
      const target = current()
      if (!target) return
      const { dir, unchanged } = target
      const picked = await window.showOpenDialog({
        title: `导入酒馆角色卡或世界书到《${path.basename(dir)}》`,
        openLabel: '选择 JSON / PNG',
        canSelectFiles: true,
        canSelectFolders: false,
        canSelectMany: false,
        filters: { '酒馆角色卡或世界书': ['json', 'png'] },
      })
      const src = picked?.[0]
      if (src?.scheme !== 'file') return
      try {
        const stat = fs.lstatSync(src.fsPath)
        if (!stat.isFile() || stat.size > 8 * 1024 * 1024 || !/\.(json|png)$/i.test(src.fsPath)) {
          void window.showWarningMessage('请选择不超过 8 MB 的普通 JSON 或 PNG 文件。')
          return
        }
        const bytes = fs.readFileSync(src.fsPath)
        const parsed = parseTavernAsset(path.basename(src.fsPath), bytes)
        if (!parsed.ok) {
          void window.showWarningMessage(parsed.message)
          return
        }
        const preview = parsed.cards.slice(0, 6).map(c => `· [${cardKinds[c.kind].title}] ${c.name}`).join('\n')
        const more = parsed.cards.length > 6 ? `\n…等共 ${parsed.cards.length} 张卡片` : ''
        const stripped = parsed.droppedFields.length
          ? `\n已自动剔除系统指令字段：${parsed.droppedFields.join('、')}`
          : ''
        const ok = await window.showInformationMessage(
          `将 ${parsed.cards.length} 张${parsed.sourceKind === 'character' ? '角色与世界书' : '世界书'}卡片导入当前书稿？`,
          { modal: true, detail: preview + more + stripped + '\n\n仅写入独立设定卡，重名时自动加后缀。导入的文字可进入书稿版本和助手资料，确认前请核对来源与隐私。' },
          '导入卡片',
        )
        if (ok !== '导入卡片' || !unchanged()) return
        const created = writeImportedTavernCards(dir, parsed.cards)
        for (const file of created) options.sync(dir, toPosixRelativePath(dir, file))
        if (created[0]) await options.openCard(Uri.file(created[0]))
        void window.showInformationMessage(`已清洗并导入 ${created.length} 张设定卡。`)
      } catch (e) { error(e) }
    },
  }
}
