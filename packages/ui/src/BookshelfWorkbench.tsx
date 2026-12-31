import { useMemo, useState } from 'react'
import type { BookAccent, BookshelfCardItem } from '../../core/src/browser'
import type { BookshelfBridge } from './bridge/hostBridge'
import {
  ArrowUpRight,
  Delete,
  Flag,
  LibraryBig,
  Plus,
  Search,
} from './symbols'

type ShelfFilter = 'all' | 'mounted' | 'pinned' | 'novel' | 'academic'

const ACCENT_LABELS: Record<BookAccent, string> = {
  cobalt: '青黛',
  celadon: '青瓷',
  amber: '古铜',
  plum: '紫檀',
  slate: '松烟',
  terracotta: '赭石',
}

export function BookshelfWorkbench({
  bridge,
  notify,
}: {
  bridge: BookshelfBridge
  notify(msg: string): void
}) {
  const { state } = bridge
  const [filter, setFilter] = useState<ShelfFilter>('all')
  const [query, setQuery] = useState('')
  const [showCreateMenu, setShowCreateMenu] = useState(false)

  const counts = useMemo(() => {
    let mounted = 0
    let pinned = 0
    let novel = 0
    let academic = 0
    for (const b of state.books) {
      if (b.isMounted) mounted++
      if (b.pinned) pinned++
      if (b.kind === 'academic') academic++
      else novel++
    }
    return { total: state.books.length, mounted, pinned, novel, academic }
  }, [state.books])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return state.books.filter((b) => {
      if (filter === 'mounted' && !b.isMounted) return false
      if (filter === 'pinned' && !b.pinned) return false
      if (filter === 'novel' && b.kind !== 'novel') return false
      if (filter === 'academic' && b.kind !== 'academic') return false
      if (!q) return true
      return [b.title, b.subtitle ?? '', b.lastChapterTitle ?? '', b.rootPath, b.branch ?? '']
        .join(' ')
        .toLowerCase()
        .includes(q)
    })
  }, [state.books, filter, query])

  const act = (
    action: Parameters<BookshelfBridge['perform']>[0],
    item?: BookshelfCardItem,
    toast?: string,
  ) => {
    bridge.perform(action, item ? { bookKey: item.bookKey, rootPath: item.rootPath } : undefined)
    if (toast) notify(toast)
  }

  return (
    <main className="panel workspace entity-workbench bookshelf-workbench" aria-label="墨枢书架管理台">
      <div role="toolbar" aria-label="书架工具" className="toolbar entity-toolbar">
        <div className="indicators">
          <span className="entity-crumb">
            <LibraryBig />
            <strong>墨枢书架</strong>
            {state.books.length > 0 && (
              <small>
                {state.books.length} 部作品
                {state.mountedCount > 1 ? ` · 同窗 ${state.mountedCount} 部` : ''}
              </small>
            )}
          </span>
        </div>

        <div className="tools">
          <button
            className="primary"
            title="新建作品"
            aria-label="新建作品"
            aria-expanded={showCreateMenu}
            onClick={() => setShowCreateMenu((v) => !v)}
          >
            <Plus />
            <span>新建作品</span>
          </button>
          {bridge.native && (
            <>
              <button
                title="打开已有书稿目录"
                aria-label="打开目录"
                onClick={() => act('openFolder')}
              >
                <span>打开目录</span>
              </button>
              <button
                title={state.bookshelfRoot ? `默认书柜目录：${state.bookshelfRoot}` : '设置默认书柜目录'}
                aria-label="设置默认书柜目录"
                onClick={() => act('setShelfRoot')}
              >
                <span>书柜目录</span>
              </button>
            </>
          )}
          {bridge.openSetup && <button onClick={bridge.openSetup}>写作设置与引导</button>}
          {bridge.reload && (
            <button title="刷新书架" aria-label="刷新书架" onClick={() => bridge.reload?.()}>
              <span>刷新</span>
            </button>
          )}
        </div>
      </div>

      {showCreateMenu && (
        <div className="bookshelf-create-strip" role="group" aria-label="选择新建模板">
          <button
            onClick={() => {
              setShowCreateMenu(false)
              act('initNovel')
            }}
          >
            长篇小说（空白工程）
          </button>
          <button
            onClick={() => {
              setShowCreateMenu(false)
              act('initAcademic')
            }}
          >
            学术原典与实验考据
          </button>
          <button
            onClick={() => {
              setShowCreateMenu(false)
              act('cloneExample')
            }}
          >
            复制《青云问道》示例
          </button>
          {bridge.native && (
            <button
              onClick={() => {
                setShowCreateMenu(false)
                act('importManuscript')
              }}
            >
              导入旧稿为新书副本
            </button>
          )}
          <button
            className="quiet"
            onClick={() => setShowCreateMenu(false)}
          >
            收起
          </button>
        </div>
      )}

      <div className="workbench-body">
        {state.books.length === 0 ? (
          <section className="binding-help">
            <h2>尚未登记书稿项目</h2>
            <p>新建独立书稿（自带 Git 主线与 .gitignore）或打开已有文件夹，后续可在此一键切换、置顶与并排挂载。</p>
            <div className="bookshelf-empty-actions">
              <button className="primary" onClick={() => act('initNovel')}>
                新建长篇小说
              </button>
              <button onClick={() => act('initAcademic')}>
                新建学术考据
              </button>
              <button onClick={() => act('cloneExample')}>
                复制《青云问道》示例
              </button>
              {bridge.native && (
                <>
                  <button onClick={() => act('importManuscript')}>
                    导入旧稿为新书副本
                  </button>
                  <button onClick={() => act('openFolder')}>
                    打开已有目录
                  </button>
                </>
              )}
            </div>
          </section>
        ) : (
          <>
            <div className="workbench-controls">
              <div className="ref-filter-pills" role="group" aria-label="作品筛选">
                <button aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
                  全部 ({counts.total})
                </button>
                {state.mountedCount > 1 && (
                  <button aria-pressed={filter === 'mounted'} onClick={() => setFilter('mounted')}>
                    本窗口 ({counts.mounted})
                  </button>
                )}
                <button aria-pressed={filter === 'pinned'} onClick={() => setFilter('pinned')}>
                  置顶 ({counts.pinned})
                </button>
                <button aria-pressed={filter === 'novel'} onClick={() => setFilter('novel')}>
                  小说 ({counts.novel})
                </button>
                <button aria-pressed={filter === 'academic'} onClick={() => setFilter('academic')}>
                  学术考据 ({counts.academic})
                </button>
                {bridge.native && state.missingCount > 0 && (
                  <button
                    className="danger-pill"
                    title="移除全部路径已不存在的历史记录"
                    aria-label={`清理失效记录（${state.missingCount}）`}
                    onClick={() => act('pruneMissing')}
                  >
                    清理失效 ({state.missingCount})
                  </button>
                )}
              </div>
              <label className="workbench-search">
                <Search />
                <input
                  aria-label="搜索书架"
                  placeholder="按书名、上次章节或路径筛选…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
            </div>

            {state.bookshelfRoot && (
              <p className="bookshelf-root-note">
                默认书柜目录：<code>{state.bookshelfRoot}</code>
              </p>
            )}

            {filtered.length === 0 ? (
              <div className="entity-card">
                <p className="empty-col">暂无匹配的作品记录。</p>
              </div>
            ) : (
              <div className="bookshelf-grid">
                {filtered.map((book) => {
                  const metaParts: string[] = []
                  if (typeof book.chapterCount === 'number' && book.chapterCount > 0) {
                    metaParts.push(`${book.chapterCount} 章`)
                  }
                  if (typeof book.wordCount === 'number' && book.wordCount > 0) {
                    metaParts.push(`${book.wordCount.toLocaleString('zh-CN')} 字`)
                  }
                  if (book.branch) {
                    metaParts.push(book.branch === 'main' || book.branch === 'master' ? '主线' : book.branch)
                  }
                  if (book.lastChapterTitle) {
                    metaParts.push(`上次：${book.lastChapterTitle}`)
                  }
                  return (
                    <article
                      key={book.bookKey}
                      className={
                        'bookshelf-card' +
                        (book.isActive ? ' is-active' : '') +
                        (!book.exists ? ' is-missing' : '')
                      }
                    >
                      <button
                        type="button"
                        className="book-monogram"
                        data-accent={book.accent}
                        title={`切换色标（当前：${ACCENT_LABELS[book.accent]}）`}
                        aria-label={`切换《${book.title}》色标`}
                        onClick={() => act('cycleAccent', book)}
                      >
                        {book.monogram}
                      </button>

                      <div className="bookshelf-card-main">
                        <div className="bookshelf-card-head">
                          <h3>{book.title}</h3>
                          <div className="bookshelf-badges">
                            {book.isActive && <span className="shelf-badge active">当前</span>}
                            {book.pinned && <span className="shelf-badge pinned">置顶</span>}
                            <span className="shelf-badge">
                              {book.kind === 'academic' ? '学术考据' : '长篇小说'}
                            </span>
                            {book.isExample && <span className="shelf-badge">示例</span>}
                            {book.sharedParentGit && <span className="shelf-badge warn">共享仓</span>}
                            {!book.exists && <span className="shelf-badge warn">路径已变动</span>}
                          </div>
                        </div>

                        {book.subtitle && <p className="bookshelf-subtitle">{book.subtitle}</p>}
                        {metaParts.length > 0 && (
                          <p className="bookshelf-meta">{metaParts.join(' · ')}</p>
                        )}
                        <code className="bookshelf-path">{book.rootPath}</code>

                        <div className="bookshelf-actions">
                          {!book.exists ? (
                            <>
                              <button
                                className="primary"
                                aria-label={`重新定位《${book.title}》目录`}
                                onClick={() => act('relocate', book)}
                              >
                                重新定位目录…
                              </button>
                              <button
                                aria-label={`移除失效记录《${book.title}》`}
                                onClick={() => act('remove', book)}
                              >
                                <Delete />
                                <span>移除记录</span>
                              </button>
                            </>
                          ) : book.isMounted ? (
                            <>
                              <button
                                className="primary"
                                aria-label={book.isActive ? `继续写作《${book.title}》` : `切换到《${book.title}》`}
                                onClick={() => act('focus', book)}
                              >
                                {book.isActive ? '继续写作' : '切换并续写'}
                                <ArrowUpRight />
                              </button>
                              {bridge.native && (
                                <button
                                  aria-label={`在新窗口打开《${book.title}》`}
                                  onClick={() => act('openNew', book)}
                                >
                                  新窗口
                                </button>
                              )}
                              {bridge.native && book.canDetach && (
                                <button
                                  aria-label={`从本窗口移除《${book.title}》`}
                                  onClick={() => act('detach', book)}
                                >
                                  从本窗口移除
                                </button>
                              )}
                              <button
                                aria-label={book.pinned ? `取消置顶《${book.title}》` : `置顶《${book.title}》`}
                                aria-pressed={book.pinned}
                                onClick={() => act('togglePin', book)}
                              >
                                <Flag />
                                <span>{book.pinned ? '取消置顶' : '置顶'}</span>
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                className="primary"
                                aria-label={`在当前窗口打开《${book.title}》`}
                                onClick={() => act('openCurrent', book)}
                              >
                                在此窗口打开
                              </button>
                              {bridge.native && (
                                <>
                                  <button
                                    aria-label={`在新窗口打开《${book.title}》`}
                                    onClick={() => act('openNew', book)}
                                  >
                                    新窗口
                                  </button>
                                  <button
                                    aria-label={`在本窗口添加《${book.title}》`}
                                    onClick={() => act('attach', book)}
                                  >
                                    添加到本窗口
                                  </button>
                                </>
                              )}
                              <button
                                aria-label={book.pinned ? `取消置顶《${book.title}》` : `置顶《${book.title}》`}
                                aria-pressed={book.pinned}
                                onClick={() => act('togglePin', book)}
                              >
                                <Flag />
                                <span>{book.pinned ? '取消置顶' : '置顶'}</span>
                              </button>
                              {bridge.native && (
                                <button
                                  className="quiet"
                                  title="从书架列表移除（不删除磁盘文件）"
                                  aria-label={`移除记录《${book.title}》`}
                                  onClick={() => act('remove', book)}
                                >
                                  <Delete />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </>
        )}
      </div>
    </main>
  )
}
