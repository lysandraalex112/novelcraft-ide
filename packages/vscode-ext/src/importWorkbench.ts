import * as vscode from 'vscode'
import { storyBranch } from '../../core/src/git'
import { requestCandidateWithStatus, type manualModel } from '../../core/src/manualModel'
import type { AuthorDefaults, AuthorProfile } from '../../shared/authorProfile'
import type { BackgroundQueue } from './backgroundQueue'
import { modelFingerprint, planBootstrap, runBootstrap, type ApprovedBootstrap, type BootstrapMode } from './importBootstrap'
import { changeDraft, listDrafts, type ImportDraft } from './importDrafts'
import { requestSubscriptionCandidate } from './subscription'

type Host = {
  active(): string | undefined
  profile(): AuthorProfile | undefined
  custom(): Promise<ReturnType<typeof manualModel>>
  subscription: boolean
  queue: BackgroundQueue
  epoch(): number
  changed(root: string): void
}
type Answer = ApprovedBootstrap | 'local' | 'cancel' | 'fallback'
const labels = { character: '人物', location: '地点', concept: '设定', audit: '待核对' }

export function importWorkbench(host: Host) {
  const { window, workspace } = vscode
  const status = window.createStatusBarItem(vscode.StatusBarAlignment.Left, 94)
  status.command = 'novelcraft.importDrafts'
  let job: { stop: AbortController; root: string; branch: string; total: number; done: number; pending: number } | undefined
  let note: { root: string; text: string } | undefined
  let closed = false
  const trusted = () => !closed && workspace.isTrusted === true
  const same = (root: string, branch: string) => trusted() && host.active() === root && storyBranch(root) === branch
  function refresh(added?: number) {
    if (closed) return
    const root = host.active(), branch = root && storyBranch(root)
    if (!root || !branch || !trusted()) { status.hide(); return }
    try {
      const running = job?.root === root && job.branch === branch && !job.stop.signal.aborted
      const n = running && job && added !== undefined ? job.pending + added : listDrafts(root, branch).length
      if (running && job) job.pending = n
      const message = note?.root === root ? note.text : ''
      if (!running && !n && !message) { status.hide(); return }
      const title = n ? '待确认设定 ' + n : running ? '整理设定' : '迁入记录'
      status.text = (running ? '$(sync~spin) ' : '$(notebook) ') + title + (running && job?.total ? ' · ' + job.done + '/' + job.total : '')
      status.tooltip = [message, '逐张核对或补提设定。助手不会修改正文与现有卡片。'].filter(Boolean).join('\n')
      status.show()
    } catch { status.hide() }
  }

  async function approve(root: string, mode: BootstrapMode, d: AuthorDefaults, signal: AbortSignal, migration = true): Promise<Answer> {
    if (!trusted() || signal.aborted) return 'cancel'
    const route = d.channel
    const cfg = route === 'custom' && d.ticketPolicy !== 'localOnly' ? await host.custom() : undefined
    if (!trusted() || signal.aborted) return 'cancel'
    const unavailable = async (reason: string): Promise<Answer> => {
      if (!migration) {
        void window.showInformationMessage(reason + ' 可在写作设置中选择助手，之后从「核对与补提设定」重试。')
        return 'cancel'
      }
      void window.showInformationMessage(reason + ' 已改用本机迁入，缺少的角色卡与大纲会留空。稍后可用「核对与补提设定」。')
      return 'fallback'
    }
    if (route === 'offline' || d.ticketPolicy === 'localOnly') return unavailable('当前只在本机处理。')
    if (route === 'custom' ? !cfg : !host.subscription) return unavailable('尚未连接所选助手。')
    let plan
    try { plan = await planBootstrap(root, mode, d.tokenBudget, signal) }
    catch { return signal.aborted || !trusted() ? 'cancel' : unavailable('材料不足、含敏感信息或超过处理上限。') }
    if (signal.aborted || !trusted()) return 'cancel'
    const target = cfg ? new URL(cfg.url).host + ' · ' + cfg.model : 'Antigravity 订阅'
    const summary = mode === 'extract' ? '正文共 ' + plan.chapters + ' 章' :
      '旧设定及大纲 ' + plan.references + ' 份和末尾 ' + plan.chapters + ' 章'
    const yes = '同意本次分批处理'
    const local = '仅本机迁入'
    const result = await window.showWarningMessage('允许将' + summary + '交给 ' + target + '？', {
      modal: true,
      detail: [
        mode === 'extract' ? '助手只读提取设定，逐张留给你确认。' : '助手只对照设定与近期正文，列出可能的矛盾。',
        '共 ' + plan.batches.length + ' 批，预计输入约 ' + plan.estimated.toLocaleString('zh-CN') + ' 个计费单位，可能产生费用或占用订阅额度。',
        '不含私注、文件头或本机目录。只授权本次已核对内容，不包含后续写作。可从底栏停止余下批次。',
      ].join('\n'),
    }, yes, ...(migration ? [local] : []))
    if (!trusted() || signal.aborted) return 'cancel'
    if (result !== yes) return result === local ? 'local' : 'cancel'
    return { mode, route, budget: d.tokenBudget, destination: modelFingerprint(cfg), digest: plan.digest }
  }

  async function start(root: string, approved: ApprovedBootstrap) {
    const branch = storyBranch(root)
    const profile = host.profile()
    if (!branch || !profile || !same(root, branch) || job || closed) return
    const epoch = host.epoch()
    const stop = new AbortController()
    const state = job = { root, stop, branch, total: 0, done: 0, pending: 0 }
    const ready = () => {
      const live = host.profile()
      return !stop.signal.aborted && same(root, branch) && host.epoch() === epoch && live?.revision === profile.revision &&
        live.defaults.channel === approved.route && live.defaults.ticketPolicy !== 'localOnly' && live.defaults.tokenBudget === approved.budget
    }
    const failure = '已停止本次整理。请检查材料、助手和权限，已收到的草稿会保留，余下内容不会自动重发。'
    note = undefined
    try {
      const cfg = approved.route === 'custom' ? await host.custom() : undefined
      if (!ready() || (approved.route === 'custom' ? !cfg : !host.subscription) || approved.destination !== modelFingerprint(cfg)) {
        note = { root, text: failure }
        return
      }
      refresh()
      const plan = await planBootstrap(root, approved.mode, approved.budget, stop.signal)
      if (!ready()) { note = { root, text: failure }; return }
      state.total = plan.batches.length
      let received = 0
      refresh(0)
      const result = await runBootstrap(host.queue, {
        root, branch, plan, approved, signal: stop.signal, ready,
        send: (text, signal, allowed) => cfg
          ? requestCandidateWithStatus(cfg, text, allowed(), signal, fetch, 'import')
          : requestSubscriptionCandidate(text, signal, allowed, 'import'),
        progress(done, count) {
          state.done = done
          refresh(count - received)
          received = count
        },
      })
      if (!result.ok) note = { root, text: failure }
      else if (!result.count) note = { root, text: '本次处理完成，没有新增待确认的项目。' }
    } catch { note = { root, text: failure } }
    finally { if (job === state) job = undefined; refresh() }
  }

  async function review(root: string, branch: string, draft: ImportDraft) {
    const audit = draft.kind === 'audit'
    const remove = audit ? '标为已阅' : '丢弃'
    const action = await window.showInformationMessage(labels[draft.kind] + ' · ' + draft.name,
      { modal: true, detail: draft.body }, ...(audit ? [] : ['采纳为新卡']), '编辑', remove)
    if (!same(root, branch) || !action) return
    if (action === '编辑') {
      const name = await window.showInputBox({ title: '修改标题', value: draft.name })
      if (!name || !same(root, branch)) return
      const body = await window.showInputBox({ title: '修改草稿内容', value: draft.body })
      if (!body || !same(root, branch)) return
      changeDraft(root, draft, 'edit', { name: name.trim(), body: body.trim() })
    } else if (action === remove) changeDraft(root, draft, 'discard')
    else if (action === '采纳为新卡') {
      changeDraft(root, draft, 'adopt')
      host.changed(root)
    }
  }

  async function show() {
    const root = host.active(), profile = host.profile(), branch = root && storyBranch(root)
    if (!root || !branch || !profile || !same(root, branch)) {
      void window.showInformationMessage('请先打开已迁入的本机书稿。')
      return
    }
    try {
      const items: (vscode.QuickPickItem & { draft?: ImportDraft; action?: BootstrapMode | 'stop' | 'settings' })[] =
        listDrafts(root, branch).map(draft => ({ label: draft.name, description: labels[draft.kind], detail: draft.body, draft }))
      if (job?.root === root) items.push({ label: '$(debug-stop) 停止本次处理', action: 'stop' })
      else items.push(
        { label: '$(sparkle) 补提设定', description: '按当前内容重新核对迁入的正文', action: 'extract' },
        { label: '$(search) 核对旧设定', description: '旧设定、大纲与迁入的末三章', action: 'audit' })
      items.push({ label: '$(settings-gear) 写作设置与引导', action: 'settings' })
      const pick = await window.showQuickPick(items, {
        title: '核对与补提设定', placeHolder: note?.root === root ? note.text : '逐张确认，现有设定和正文保持原样', matchOnDetail: true,
      })
      if (note?.root === root) note = undefined
      if (!pick || !same(root, branch)) return
      if (pick.draft) await review(root, branch, pick.draft)
      else if (pick.action === 'stop') job?.stop.abort()
      else if (pick.action === 'settings') await vscode.commands.executeCommand('novelcraft.setup')
      else if (pick.action && !job) {
        const answer = await approve(root, pick.action, profile.defaults, new AbortController().signal, false)
        if (typeof answer === 'object' && same(root, branch) && profile.revision === host.profile()?.revision) void start(root, answer)
      }
    } catch (error) {
      void window.showWarningMessage(error instanceof Error && !('code' in error) && /^[\u4e00-\u9fff]/.test(error.message)
        ? error.message : '暂时无法处理草稿，请核对文件及写入权限。')
    } finally { refresh() }
  }

  return {
    approve, start, show, refresh,
    running: () => Boolean(job),
    stop() { job?.stop.abort() },
    dispose() { closed = true; job?.stop.abort(); status.dispose() },
  }
}
