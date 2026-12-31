import { window } from 'vscode'
import {
  inspectChapterSilently, type Chapter, type Diagnostic, type Entry, type SilentInspectionSuggestion,
  type TimelineChapterInput,
} from '../../core/src/index'
import type { AuthorDefaults } from '../../shared/authorProfile'
import type { BackgroundQueue } from './backgroundQueue'

type Inspection = {
  before?: readonly string[]
  chapter: Chapter
  raw: string
  defaults?: AuthorDefaults
  root: string
  sourcePath: string
  branch: string
  background: BackgroundQueue
  ready(): boolean
  diagnostics(chapter: Chapter): Diagnostic[]
  research?(): { entries: readonly Entry[]; allChapters?: readonly TimelineChapterInput[] }
  jump(issue: SilentInspectionSuggestion): void
}

export async function runLocalInspection(options: Inspection) {
  const { before, chapter, raw, defaults, root, branch, sourcePath, background, ready } = options
  const manual = before === undefined
  const checks = defaults?.silentChecks ?? ['punctuation', 'cliche']
  const inform = (message: string) => {
    if (manual) void window.showInformationMessage(message)
    else if (defaults?.notifyBadge !== false) window.setStatusBarMessage?.('$(checklist) ' + message, 5500)
  }
  if (!checks.length) { if (manual) inform('请先在「写作设置与引导」第四步选择巡检项目。'); return }
  try {
    if (!ready()) return
    const issues = inspectChapterSilently(before ?? [], chapter.paragraphs, {
      checks,
      quoteStyle: defaults?.paper.quoteStyle,
      autoPunctuation: defaults?.paper.autoPunctuation,
      diagnostics: checks.some(k => k !== 'punctuation') ? options.diagnostics(chapter) : [],
      research: checks.includes('dataDrift') && options.research
        ? { ...options.research(), chapter, currentBranch: branch } : undefined,
    })
    if (!issues.length) { if (manual) inform('已按所选项目巡检本章，未发现需要核对的地方。'); return }
    const submit = (issue: SilentInspectionSuggestion) => {
      const { replacement, note, line, fromOffset, toOffset, selectionText } = issue
      if (!replacement) return
      return background.submit({
        root, branch, route: 'local', ready, manual,
        draft: {
          line, fromOffset, toOffset, selectionText,
          chapterId: chapter.id, chapterTitle: chapter.title, sourcePath,
          originalRaw: raw, baseParagraphs: chapter.paragraphs, instruction: note,
          markdown: note + '\n\n' + selectionText,
        },
        execute: async () => ({ text: replacement }),
      })
    }
    if (manual) {
      const selected = await window.showQuickPick(issues.map(issue => ({
        label: '第 ' + (issue.line + 1) + ' 段 · ' + (issue.replacement ? '生成排印待审候选' : issue.note),
        description: issue.replacement ? issue.replacement.slice(0, 70) : '定位原文',
        detail: issue.replacement ? '选中后将本章底稿与候选保存在本书 .novel/tasks，不会修改原稿。' : undefined,
        issue,
      })), { title: '本章巡检 · ' + issues.length + ' 处可核对', placeHolder: '选择一项定位或生成本机候选，不会发送给助手' })
      if (!selected) return
      if (!ready()) { inform('当前书稿或设置已有变化，请重新巡检。'); return }
      const result = submit(selected.issue)
      if (!result) options.jump(selected.issue)
      else inform(result.ok ? '本机校对已入队，可在「本书后台工单」核对。' : result.message)
      return
    }
    // Automatic inspection may produce at most one new ticket per idle period.
    // Status messages never focus a webview, move the caret or open a drawer.
    const candidate = issues.find(issue => issue.replacement)
    const created = candidate && submit(candidate)?.ok
    const count = issues.length - (created ? 1 : 0)
    if (count && (!candidate || issues.length > 1)) inform('本章还有 ' + count + ' 处可核对 · 运行「巡检本章」查看')
  } catch {
    inform('巡检未完成，请检查本书词库和资料能否读取。')
  }
}
