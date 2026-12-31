import path from 'node:path'
import * as vscode from 'vscode'
import {
  BACKGROUND_LABELS, canonicalBookKey, documentCacheKey, isWorkspaceChapter, listRevisionTaskRecords,
  readRevisionTaskRecord, storyBranch, taskStatusLabel, type RevisionTaskRecord,
} from '../../core/src/index'
import type { BackgroundQueue } from './backgroundQueue'

export function proofSetting(root: string, branch: string) {
  return 'novelcraft.proof.' + documentCacheKey({ sourcePath: canonicalBookKey(root), branch })
}

type Options = {
  active(): string | undefined
  settings: vscode.Memento
  queue: BackgroundQueue
  cancelProofs(): void
  inspect?(): Promise<void>
  sessionActive?(): boolean
  revokeSession?(): void
  reveal(root: string, task: RevisionTaskRecord): Promise<void>
}
export function backgroundBook(options: Options) {
  const { window, workspace } = vscode
  const { settings, queue } = options
  const enabled = (root: string, branch: string) => settings.get<boolean>(proofSetting(root, branch)) === true
  async function show() {
    const root = options.active()
    const branch = root && storyBranch(root)
    if (!root || !branch || !workspace.isTrusted) {
      void window.showInformationMessage('请先打开受信任的本机书稿。')
      return
    }
    const same = () => workspace.isTrusted && options.active() === root && storyBranch(root) === branch
    const on = enabled(root, branch)
    let tasks: RevisionTaskRecord[]
    try {
      tasks = listRevisionTaskRecords(root).filter(t => t.background && t.branch === branch)
        .map(t => queue.describe(t))
    } catch {
      void window.showInformationMessage('暂时无法读取本书工单，请检查书稿位置和读取权限。')
      return
    }
    const items: Array<vscode.QuickPickItem & { task?: RevisionTaskRecord; toggle?: boolean; inspect?: boolean; revoke?: boolean }> = [
      {
        label: on ? '$(debug-pause) 停止本机校对' : '$(check) 开启本机校对',
        description: on ? '仅本书当前剧情线 · 已开启' : '仅本书当前剧情线 · 未开启',
        detail: '使用写作设置中的触发时机与巡检项目。只留待审候选，不改正文，不发送给助手。',
        toggle: true,
      },
    ]
    if (options.inspect) items.push({
      label: '$(search) 巡检本章', inspect: true, detail: '立即在本机检查当前章，可定位疑点或选择生成排印候选。',
    })
    if (options.sessionActive?.()) items.push({
      label: '$(circle-slash) 撤销本会话后台授权', revoke: true,
      detail: '停止本窗口中的订阅和自配后台请求，保留已收到的候选。已发送的材料无法收回。',
    })
    for (const t of tasks) {
      const status = taskStatusLabel(t)
      const hint = status === '待核实' ? '本窗口无法核实执行情况，请勿重复发送。' : t.errorMessage || t.resultNote
      items.push({
        label: status + ' · ' + t.chapterTitle + ' · 第 ' + (t.line + 1) + ' 段',
        description: BACKGROUND_LABELS[t.background!],
        detail: hint || t.instruction.slice(0, 100),
        task: t,
      })
    }
    const item = await window.showQuickPick(items, {
      title: '本书后台工单 · ' + path.basename(root) + ' · ' + branch,
      placeHolder: tasks.length ? '选工单回到原章核对，或撤回尚未完成的任务' : '还没有后台工单。可在正文选段后新建改稿任务。',
      matchOnDescription: true, matchOnDetail: true,
    })
    if (!item || !same()) return
    if (item.inspect) { await options.inspect?.(); return }
    if (item.revoke) { options.revokeSession?.(); return }
    if (item.toggle) {
      if (!on) {
        const answer = await window.showInformationMessage('为本书当前剧情线开启本机校对？', {
          modal: true,
          detail: '按写作设置在停笔或保存后检查改动段落。「仅手动触发」时请选「巡检本章」。最多保留三份未处理的校对。工单与整章底稿留在本书 .novel/tasks 中，不会外发。可从「本书后台工单」随时关闭。',
        }, '开启本机校对')
        if (answer !== '开启本机校对' || !same()) return
      }
      await settings.update(proofSetting(root, branch), on ? undefined : true)
      if (on) {
        options.cancelProofs()
        queue.revoke('local')
      }
      void window.showInformationMessage(on ? '本书当前剧情线的本机校对已关闭。' : '本机校对已开启，可在本章改稿任务中核对候选。')
      return
    }
    const task = item.task
    if (!task) return
    if (['submitted', 'generated', 'pending_review'].includes(task.status)) {
      const choice = await window.showQuickPick([
        { label: '回到原章核对', withdraw: false, description: task.sourcePath },
        { label: '撤回这份工单', withdraw: true, description: '不再接收候选，已发出的材料无法收回' },
      ], { title: task.title, placeHolder: '选择下一步' })
      if (!choice || !same()) return
      if (choice.withdraw) {
        const ok = queue.withdraw(root, task.id, task.receiptVersion ?? task.receiptVerifiedAt ?? '')
        void window.showInformationMessage(ok ? '此工单已撤回，正文未变。' : '工单状态已更新，请重新核对。')
        return
      }
    }
    const current = readRevisionTaskRecord(root, task.id)
    if (!current?.background || current.branch !== branch || current.sourcePath !== task.sourcePath ||
        !isWorkspaceChapter(root, task.sourcePath) || !same()) {
      void window.showInformationMessage('原章或工单位置已变化。请回到原书核对。')
      return
    }
    await options.reveal(root, current)
  }
  return { enabled, show }
}
