import { useId } from 'react'
import ArrowLeftUrl from '@material-symbols/svg-400/rounded/arrow_back.svg?inline'
import ArrowUpUrl from '@material-symbols/svg-400/rounded/keyboard_arrow_up.svg?inline'
import ArrowUpRightUrl from '@material-symbols/svg-400/rounded/north_east.svg?inline'
import BookOpenUrl from '@material-symbols/svg-400/rounded/menu_book.svg?inline'
import BookOpenTextUrl from '@material-symbols/svg-400/rounded/dictionary.svg?inline'
import CheckUrl from '@material-symbols/svg-400/rounded/check.svg?inline'
import ChecklistUrl from '@material-symbols/svg-400/rounded/checklist.svg?inline'
import ChevronDownUrl from '@material-symbols/svg-400/rounded/keyboard_arrow_down.svg?inline'
import ChevronLeftUrl from '@material-symbols/svg-400/rounded/chevron_left.svg?inline'
import ChevronRightUrl from '@material-symbols/svg-400/rounded/chevron_right.svg?inline'
import CiteUrl from '@material-symbols/svg-400/rounded/format_quote.svg?inline'
import CopyUrl from '@material-symbols/svg-400/rounded/content_copy.svg?inline'
import DataUrl from '@material-symbols/svg-400/rounded/analytics.svg?inline'
import DeleteUrl from '@material-symbols/svg-400/rounded/delete.svg?inline'
import DifferenceUrl from '@material-symbols/svg-400/rounded/difference.svg?inline'
import DocUrl from '@material-symbols/svg-400/rounded/description.svg?inline'
import DownloadUrl from '@material-symbols/svg-400/rounded/download.svg?inline'
import EllipsisUrl from '@material-symbols/svg-400/rounded/more_horiz.svg?inline'
import FeatherUrl from '@material-symbols/svg-400/rounded/ink_pen.svg?inline'
import FilterUrl from '@material-symbols/svg-400/rounded/filter_list.svg?inline'
import FlagUrl from '@material-symbols/svg-400/rounded/bookmark.svg?inline'
import FunctionsUrl from '@material-symbols/svg-400/rounded/functions.svg?inline'
import GitBranchUrl from '@material-symbols/svg-400/rounded/account_tree.svg?inline'
import HistoryUrl from '@material-symbols/svg-400/rounded/history.svg?inline'
import IssueUrl from '@material-symbols/svg-400/rounded/warning.svg?inline'
import JumpUrl from '@material-symbols/svg-400/rounded/arrow_outward.svg?inline'
import LayersUrl from '@material-symbols/svg-400/rounded/stacks.svg?inline'
import LibraryBigUrl from '@material-symbols/svg-400/rounded/person_book.svg?inline'
import LineNumUrl from '@material-symbols/svg-400/rounded/format_list_numbered.svg?inline'
import ListTreeUrl from '@material-symbols/svg-400/rounded/format_list_bulleted.svg?inline'
import MarkUrl from '@material-symbols/svg-400/rounded/format_ink_highlighter.svg?inline'
import MaximizeUrl from '@material-symbols/svg-400/rounded/fullscreen.svg?inline'
import MenuUrl from '@material-symbols/svg-400/rounded/tune.svg?inline'
import MinimizeUrl from '@material-symbols/svg-400/rounded/fullscreen_exit.svg?inline'
import MoonUrl from '@material-symbols/svg-400/rounded/dark_mode.svg?inline'
import OutlineUrl from '@material-symbols/svg-400/rounded/toc.svg?inline'
import PanelBottomUrl from '@material-symbols/svg-400/rounded/bottom_panel_open.svg?inline'
import PanelLeftUrl from '@material-symbols/svg-400/rounded/left_panel_open.svg?inline'
import PencilLineUrl from '@material-symbols/svg-400/rounded/edit.svg?inline'
import PenLineUrl from '@material-symbols/svg-400/rounded/edit_note.svg?inline'
import PersonUrl from '@material-symbols/svg-400/rounded/person.svg?inline'
import PlusUrl from '@material-symbols/svg-400/rounded/add.svg?inline'
import Redo2Url from '@material-symbols/svg-400/rounded/redo.svg?inline'
import ScanTextUrl from '@material-symbols/svg-400/rounded/fact_check.svg?inline'
import SearchUrl from '@material-symbols/svg-400/rounded/search.svg?inline'
import SourceUrl from '@material-symbols/svg-400/rounded/code.svg?inline'
import SunUrl from '@material-symbols/svg-400/rounded/light_mode.svg?inline'
import Undo2Url from '@material-symbols/svg-400/rounded/undo.svg?inline'
import XUrl from '@material-symbols/svg-400/rounded/close.svg?inline'

function symbol(url: string) {
  return function SymbolIcon() {
    return <span className="symbol" aria-hidden="true" style={{ maskImage: 'url("' + url + '")' }} />
  }
}

export const ArrowLeft = symbol(ArrowLeftUrl)
export const ArrowUp = symbol(ArrowUpUrl)
export const ArrowUpRight = symbol(ArrowUpRightUrl)
export const BookOpen = symbol(BookOpenUrl)
export const BookOpenText = symbol(BookOpenTextUrl)
export const Check = symbol(CheckUrl)
export const Checklist = symbol(ChecklistUrl)
export const ChevronDown = symbol(ChevronDownUrl)
export const ChevronLeft = symbol(ChevronLeftUrl)
export const ChevronRight = symbol(ChevronRightUrl)
export const Cite = symbol(CiteUrl)
export const Copy = symbol(CopyUrl)
export const Data = symbol(DataUrl)
export const Delete = symbol(DeleteUrl)
export const Difference = symbol(DifferenceUrl)
export const Doc = symbol(DocUrl)
export const Download = symbol(DownloadUrl)
export const Ellipsis = symbol(EllipsisUrl)
export const Feather = symbol(FeatherUrl)
export const Filter = symbol(FilterUrl)
export const Flag = symbol(FlagUrl)
export const Formula = symbol(FunctionsUrl)
export const GitBranch = symbol(GitBranchUrl)
export const History = symbol(HistoryUrl)
export const Issue = symbol(IssueUrl)
export const Jump = symbol(JumpUrl)
export const Layers = symbol(LayersUrl)
export const LibraryBig = symbol(LibraryBigUrl)
export const LineNum = symbol(LineNumUrl)
export const ListTree = symbol(ListTreeUrl)
export const Mark = symbol(MarkUrl)
export const Maximize = symbol(MaximizeUrl)
export const Menu = symbol(MenuUrl)
export const Minimize = symbol(MinimizeUrl)
export const Moon = symbol(MoonUrl)
export const Outline = symbol(OutlineUrl)
export const PanelBottom = symbol(PanelBottomUrl)
export const PanelLeft = symbol(PanelLeftUrl)
export const PencilLine = symbol(PencilLineUrl)
export const PenLine = symbol(PenLineUrl)
export const Person = symbol(PersonUrl)
export const Plus = symbol(PlusUrl)
export const Redo2 = symbol(Redo2Url)
export const ScanText = symbol(ScanTextUrl)
export const Search = symbol(SearchUrl)
export const Source = symbol(SourceUrl)
export const Sun = symbol(SunUrl)
export const Undo2 = symbol(Undo2Url)
export const X = symbol(XUrl)

export function Sparkle({ className = '' }: { className?: string }) {
  return (
    <svg
      className={'sparkle-icon ' + className}
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M12 2C12.8 7.4 16.6 11.2 22 12C16.6 12.8 12.8 16.6 12 22C11.2 16.6 7.4 12.8 2 12C7.4 11.2 11.2 7.4 12 2Z" />
    </svg>
  )
}

export function GeminiSparkle({ className = '' }: { className?: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const clipId = `gstar-clip-${uid}`
  const topId = `gstar-top-${uid}`
  const botId = `gstar-bot-${uid}`
  const leftId = `gstar-left-${uid}`
  const rightId = `gstar-right-${uid}`
  const starPath =
    'M12 1.5C12.72 7.28 16.72 11.28 22.5 12C16.72 12.72 12.72 16.72 12 22.5C11.28 16.72 7.28 12.72 1.5 12C7.28 11.28 11.28 7.28 12 1.5Z'
  return (
    <svg
      className={'gemini-star ' + className}
      viewBox="0 0 24 24"
      width="16"
      height="16"
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clipId}>
          <path d={starPath} />
        </clipPath>
        <radialGradient id={topId} cx="12" cy="2" r="10.5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FF5449" />
          <stop offset="42%" stopColor="#EA4335" />
          <stop offset="100%" stopColor="#EA4335" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={botId} cx="12" cy="22" r="10.5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2FB95D" />
          <stop offset="42%" stopColor="#34A853" />
          <stop offset="100%" stopColor="#34A853" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={leftId} cx="2" cy="12" r="10.8" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFD026" />
          <stop offset="45%" stopColor="#FBBC04" />
          <stop offset="100%" stopColor="#FBBC04" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={rightId} cx="21.5" cy="12" r="10.5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#569BFF" />
          <stop offset="48%" stopColor="#4285F4" />
          <stop offset="100%" stopColor="#4285F4" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path className="gemini-star-mono" d={starPath} fill="currentColor" />
      <g className="gemini-star-color" clipPath={`url(#${clipId})`}>
        <rect width="24" height="24" fill="#4285F4" />
        <rect width="24" height="24" fill={`url(#${leftId})`} />
        <rect width="24" height="24" fill={`url(#${topId})`} />
        <rect width="24" height="24" fill={`url(#${botId})`} />
        <rect width="24" height="24" fill={`url(#${rightId})`} />
      </g>
    </svg>
  )
}
