import { useEffect, useState } from 'react'
import type { DemoPreset } from './bridge/hostBridge'
import { chapterNo, wordCount, type Chapter } from './book'
import { useEntries } from './entries'
import {
  BookOpen,
  BookOpenText,
  Check,
  ChevronDown,
  ChevronRight,
  Data,
  Feather,
  Flag,
  LibraryBig,
  ListTree,
  Moon,
  Plus,
  Search,
  Sun,
  X,
} from './symbols'

export type Shelf = 'chapters' | 'lore' | 'search'
type LibraryProps = {
  bookTitle: string
  preset?: DemoPreset
  activeSurface?: 'chapter' | 'entity' | 'ledger' | 'outline' | 'data' | 'bookshelf'
  onSwitchPreset?(preset: DemoPreset): void
  chapters: Chapter[]
  current: number
  shelf: Shelf
  open: boolean
  dark: boolean
  onTheme(): void
  onShelf(tab: Shelf): void
  onSelect(index: number): void
  onAdd(): void
  onLore(index: number): void
  onEditLore?(index: number): void
  onOpenOutline?(): void
  onOpenLedger?(): void
  onOpenDataWorkbench?(): void
  onOpenBookshelf?(): void
  onClose(): void
}

export function Library(props: LibraryProps) {
  const { chapters, current, shelf, open, onShelf } = props
  const entries = useEntries()
  const [expanded, expand] = useState(true)
  const [menuOpen, setMenuOpen] = useState(false)
  const [query, search] = useState('')
  const q = query.trim()
  const results = chapters
    .map((ch, index) => ({ ch, index, line: ch.paragraphs.find((s) => q && s.includes(q)) }))
    .filter((r) => !q || r.line || r.ch.title.includes(q))

  const isScholar = props.preset === 'scholarly'

  useEffect(() => {
    if (!menuOpen) return
    const dismiss = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest('.shelf-title-wrap')) {
        setMenuOpen(false)
      }
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [menuOpen])

  return (
    <>
      <nav className="rail" aria-label="墨枢导航">
        <span className="logo" title="墨枢">
          <Feather />
        </span>
        <button
          title="文稿目录"
          aria-pressed={open && shelf === 'chapters'}
          onClick={() => onShelf('chapters')}
        >
          <BookOpen />
        </button>
        <button
          title="设定与原典考据"
          aria-pressed={open && shelf === 'lore'}
          onClick={() => onShelf('lore')}
        >
          <LibraryBig />
        </button>
        <button
          title="搜索全文"
          aria-pressed={open && shelf === 'search'}
          onClick={() => onShelf('search')}
        >
          <Search />
        </button>
        {props.onOpenOutline && (
          <button
            title="全书大纲编排"
            aria-pressed={props.activeSurface === 'outline'}
            onClick={props.onOpenOutline}
          >
            <ListTree />
          </button>
        )}
        {props.onOpenLedger && (
          <button
            title="伏笔与假设台账"
            aria-pressed={props.activeSurface === 'ledger'}
            onClick={props.onOpenLedger}
          >
            <Flag />
          </button>
        )}
        {props.onOpenDataWorkbench && (
          <button
            title="实验数据工作台"
            aria-pressed={props.activeSurface === 'data'}
            onClick={props.onOpenDataWorkbench}
          >
            <Data />
          </button>
        )}
        {props.onOpenBookshelf && (
          <button
            title="墨枢书架"
            aria-label="墨枢书架"
            aria-pressed={props.activeSurface === 'bookshelf'}
            onClick={props.onOpenBookshelf}
          >
            <BookOpenText />
          </button>
        )}
        <button className="push" title={props.dark ? '切换浅色' : '切换深色'} onClick={props.onTheme}>
          {props.dark ? <Sun /> : <Moon />}
        </button>
      </nav>
      {open && (
        <>
          <div className="shelf-shade" onClick={props.onClose} />
          <aside className="shelf panel" aria-label="书稿目录">
            <header>
              {props.onSwitchPreset ? (
                <div className="shelf-title-wrap">
                  <button
                    className="shelf-title-btn"
                    aria-expanded={menuOpen}
                    title="切换预览书稿"
                    onClick={() => setMenuOpen(!menuOpen)}
                  >
                    <span>{props.bookTitle}</span>
                    <ChevronDown />
                  </button>
                  {menuOpen && (
                    <div className="dropdown shelf-dropdown">
                      <div className="menu">
                        <button
                          aria-pressed={!isScholar}
                          onClick={() => {
                            setMenuOpen(false)
                            props.onSwitchPreset?.('novel')
                          }}
                        >
                          <span>小说 · 青云问道</span>
                          {!isScholar && <Check />}
                        </button>
                        <button
                          aria-pressed={isScholar}
                          onClick={() => {
                            setMenuOpen(false)
                            props.onSwitchPreset?.('scholarly')
                          }}
                        >
                          <span>学术 · 原典与模拟</span>
                          {isScholar && <Check />}
                        </button>
                        {props.onOpenBookshelf && (
                          <button
                            onClick={() => {
                              setMenuOpen(false)
                              props.onOpenBookshelf?.()
                            }}
                          >
                            <span>管理书架…</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <h2>{props.bookTitle}</h2>
              )}
              <button title="新建章节" onClick={props.onAdd}>
                <Plus />
              </button>
              <button className="compact" title="关闭目录" onClick={props.onClose}>
                <X />
              </button>
            </header>

            <div className="tabs">
              <button aria-pressed={shelf === 'chapters'} onClick={() => onShelf('chapters')}>
                <ListTree />
                {isScholar ? '章节' : '卷章'}
              </button>
              <button aria-pressed={shelf === 'lore'} onClick={() => onShelf('lore')}>
                <BookOpenText />
                {isScholar ? '原典·数据' : '设定'}
              </button>
              <button aria-pressed={shelf === 'search'} title="搜索" onClick={() => onShelf('search')}>
                <Search />
              </button>
            </div>
            <div className="shelf-scroll">
              {shelf === 'chapters' && (
                <>
                  <button className="volume" aria-expanded={expanded} onClick={() => expand(!expanded)}>
                    {expanded ? <ChevronDown /> : <ChevronRight />}
                    {isScholar ? '研究专题手稿' : '第一卷　青云初起'}
                    <small>{chapters.length} 篇</small>
                  </button>
                  {expanded &&
                    chapters.map((ch, i) => (
                      <button
                        key={ch.id}
                        type="button"
                        className="shelf-row"
                        aria-current={
                          (props.activeSurface ?? 'chapter') === 'chapter' && i === current ? 'page' : undefined
                        }
                        onClick={() => props.onSelect(i)}
                      >
                        <span>
                          <b>
                            {isScholar ? `§${i + 1}` : chapterNo(i + 1)}&ensp;{ch.title}
                          </b>
                          <small>{wordCount(ch).toLocaleString('zh-CN')}</small>
                        </span>
                      </button>
                    ))}
                </>
              )}
              {shelf === 'lore' &&
                entries.map((entry, i) => (
                  <div className="shelf-lore-item" key={entry.sourcePath ?? entry.id ?? `${entry.name}-${i}`}>
                    <button
                      className="shelf-row"
                      onClick={() => props.onLore(i)}
                    >
                      <span>
                        <b>{entry.name}</b>
                        <small>{entry.kind}</small>
                      </span>
                      <small>
                        {entry.variants?.length
                          ? `${entry.variants.length} 版本 · ${entry.summary}`
                          : entry.summary}
                      </small>
                    </button>
                    {props.onEditLore && (
                      <button
                        type="button"
                        className="shelf-edit-btn"
                        title={`编辑「${entry.name}」设定卡`}
                        onClick={() => props.onEditLore?.(i)}
                      >
                        编辑
                      </button>
                    )}
                  </div>
                ))}
              {shelf === 'search' && (
                <>
                  <input
                    type="search"
                    aria-label="搜索标题或正文"
                    placeholder="搜索标题或正文"
                    autoFocus
                    value={query}
                    onChange={(e) => search(e.target.value)}
                  />
                  {!results.length && <p className="hint">没有找到相关段落</p>}
                  {results.map(({ ch, index, line }) => (
                    <button key={ch.id} className="shelf-row" onClick={() => props.onSelect(index)}>
                      <span>
                        <b>{ch.title}</b>
                        {index === current && <Check />}
                      </span>
                      <small>{line ? line.slice(Math.max(0, line.indexOf(q) - 6)) : ch.beat}</small>
                    </button>
                  ))}
                </>
              )}
            </div>
          </aside>
        </>
      )}
    </>
  )
}
