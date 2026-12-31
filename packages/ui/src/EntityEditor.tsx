import { useEffect, useMemo, useRef, useState } from 'react'
import {
  diffWordTokens,
  relationLabel,
  type EntityDraft,
  type EntityTimelineEvent,
  type EntityTimelineKind,
  type EntryRelation,
  type ReferenceHit,
  type RelationKind,
} from '../../core/src/browser'
import type { EntityBridge } from './bridge/hostBridge'
import { Dialog } from './Panels'
import { RenameModal } from './RenameModal'
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Copy,
  Difference,
  Issue,
  Layers,
  PencilLine,
  Plus,
  Source,
  Undo2,
  X,
} from './symbols'

const TYPE_OPTIONS = [
  { value: '', label: '未指定（按自定义类型）' },
  { value: 'character', label: '人物' },
  { value: 'location', label: '地点' },
  { value: 'item', label: '道具' },
  { value: 'faction', label: '势力' },
  { value: 'rule', label: '门规 / 规则' },
  { value: 'concept', label: '概念' },
  { value: 'source', label: '原典' },
  { value: 'proposition', label: '命题' },
  { value: 'data', label: '实验数据' },
  { value: 'reference', label: '文献' },
  { value: 'foreshadowing', label: '伏笔' },
]

const RELATION_OPTIONS: Array<{ value: RelationKind; label: string }> = [
  { value: 'dependsOn', label: '依赖前提' },
  { value: 'supports', label: '支撑论据' },
  { value: 'contradicts', label: '冲突 / 商榷' },
  { value: 'refines', label: '修正 / 演化' },
  { value: 'cites', label: '引自原典' },
  { value: 'resolves', label: '回收 / 证毕' },
]

const TIMELINE_KIND_OPTIONS: Array<{ value: EntityTimelineKind; label: string }> = [
  { value: 'state', label: '状态变化' },
  { value: 'knowledge', label: '角色知情' },
  { value: 'item', label: '物品获得' },
  { value: 'relation', label: '关系演变' },
  { value: 'event', label: '剧情事件' },
]

function formatFieldsInline(fields?: Record<string, string>): string {
  if (!fields) return ''
  return Object.entries(fields)
    .map(([k, v]) => `${k}=${v}`)
    .join('；')
}

function parseFieldsInline(raw: string): Record<string, string> | undefined {
  const map: Record<string, string> = {}
  for (const seg of raw.split(/[;；\n]/)) {
    const idx = seg.indexOf('=') >= 0 ? seg.indexOf('=') : seg.indexOf('：')
    if (idx <= 0) continue
    const k = seg.slice(0, idx).trim()
    const v = seg.slice(idx + 1).trim()
    if (k && v) map[k] = v
  }
  return Object.keys(map).length > 0 ? map : undefined
}

function cloneDraft(d: EntityDraft): EntityDraft {
  return {
    ...d,
    aliases: [...d.aliases],
    excludePatterns: [...d.excludePatterns],
    currentState: d.currentState.map((r) => ({ ...r })),
    relations: d.relations.map((r) => ({ ...r })),
    timeline: (d.timeline ?? []).map((ev) => ({
      ...ev,
      fields: ev.fields ? { ...ev.fields } : undefined,
      knownBy: ev.knownBy ? [...ev.knownBy] : undefined,
    })),
    variants: d.variants.map((v) => ({ ...v })),
  }
}

function sameDraft(a: EntityDraft, b: EntityDraft): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function EntityEditor({
  bridge,
  epoch,
  notify,
}: {
  bridge: EntityBridge
  epoch: number
  notify(msg: string): void
}) {
  const { document: entityDoc, entries, report, returnOrigin } = bridge
  const [draft, setDraft] = useState<EntityDraft>(() => cloneDraft(entityDoc.draft))
  const [aliasInput, setAliasInput] = useState('')
  const [excludeInput, setExcludeInput] = useState('')
  const [activeVarIdx, setActiveVarIdx] = useState(0)
  const [compareVarIdx, setCompareVarIdx] = useState(1)
  const [compareMode, setCompareMode] = useState(false)
  const [refFilter, setRefFilter] = useState<'all' | 'explicit' | 'ambiguous'>('all')
  const [showRawSource, setShowRawSource] = useState(false)
  const [renameOpen, setRenameOpen] = useState(false)
  const syncTimerRef = useRef<number>(0)
  const latestDraftRef = useRef(draft)
  latestDraftRef.current = draft

  useEffect(() => {
    setDraft(cloneDraft(entityDoc.draft))
    setActiveVarIdx(0)
    setCompareVarIdx(1)
    setCompareMode(false)
    setShowRawSource(false)
  }, [epoch, entityDoc.sourcePath])

  const dirty = useMemo(() => !sameDraft(draft, entityDoc.draft), [draft, entityDoc.draft])

  const commitDraft = (next: EntityDraft, immediate = false) => {
    setDraft(next)
    latestDraftRef.current = next
    clearTimeout(syncTimerRef.current)
    if (bridge.native) {
      if (immediate) {
        bridge.saveDraft(next)
      } else {
        syncTimerRef.current = window.setTimeout(() => {
          bridge.saveDraft(latestDraftRef.current)
        }, 260)
      }
    }
  }

  const handleSave = () => {
    clearTimeout(syncTimerRef.current)
    const ok = bridge.saveDraft(latestDraftRef.current)
    if (ok) {
      bridge.saveFile?.()
      if (!bridge.native) notify('已无损保存设定卡（保留注释与自定义字段）')
    }
  }

  const handleOpenSource = () => {
    if (bridge.native) {
      clearTimeout(syncTimerRef.current)
      if (dirty) bridge.saveDraft(latestDraftRef.current)
      bridge.openSource?.()
    } else {
      setShowRawSource((v) => !v)
    }
  }

  useEffect(() => {
    return () => clearTimeout(syncTimerRef.current)
  }, [])

  useEffect(() => {
    return bridge.onCommand?.((command) => {
      if (command === 'source') handleOpenSource()
      else if (command === 'navigateBack') bridge.navigateBack?.()
      else if (command === 'renameEntity' && bridge.planRename && bridge.executeRename) setRenameOpen(true)
    })
  })

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault()
        handleSave()
      } else if (e.key === 'F2' && !e.ctrlKey && !e.metaKey && !e.altKey && bridge.planRename && bridge.executeRename) {
        e.preventDefault()
        setRenameOpen(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  const filteredGroups = useMemo(() => {
    const accept = (h: ReferenceHit) =>
      refFilter === 'all' ? true : refFilter === 'explicit' ? h.explicit : Boolean(h.ambiguous)
    return report.groups
      .map((vol) => {
        const chs = vol.chapters
          .map((ch) => ({ ...ch, hits: ch.hits.filter(accept) }))
          .filter((ch) => ch.hits.length > 0)
        return {
          ...vol,
          chapters: chs,
          hitCount: chs.reduce((sum, ch) => sum + ch.hits.length, 0),
        }
      })
      .filter((vol) => vol.hitCount > 0)
  }, [report, refFilter])

  const ambiguousCount = useMemo(() => {
    let n = 0
    for (const v of report.groups) {
      for (const ch of v.chapters) {
        for (const h of ch.hits) if (h.ambiguous) n++
      }
    }
    return n
  }, [report])

  const explicitCount = useMemo(() => {
    let n = 0
    for (const v of report.groups) {
      for (const ch of v.chapters) {
        for (const h of ch.hits) if (h.explicit) n++
      }
    }
    return n
  }, [report])

  const addAlias = () => {
    const val = aliasInput.trim()
    if (!val || draft.aliases.includes(val)) {
      setAliasInput('')
      return
    }
    commitDraft({ ...draft, aliases: [...draft.aliases, val] }, true)
    setAliasInput('')
  }

  const removeAlias = (idx: number) => {
    commitDraft({ ...draft, aliases: draft.aliases.filter((_, i) => i !== idx) }, true)
  }

  const addExclude = () => {
    const val = excludeInput.trim()
    if (!val || draft.excludePatterns.includes(val)) {
      setExcludeInput('')
      return
    }
    commitDraft({ ...draft, excludePatterns: [...draft.excludePatterns, val] }, true)
    setExcludeInput('')
  }

  const removeExclude = (idx: number) => {
    commitDraft({ ...draft, excludePatterns: draft.excludePatterns.filter((_, i) => i !== idx) }, true)
  }

  const addStateRow = () => {
    commitDraft({ ...draft, currentState: [...draft.currentState, { key: '', value: '' }] })
  }

  const updateStateRow = (idx: number, patchRow: Partial<{ key: string; value: string }>) => {
    const next = draft.currentState.map((r, i) => (i === idx ? { ...r, ...patchRow } : r))
    commitDraft({ ...draft, currentState: next })
  }

  const removeStateRow = (idx: number) => {
    commitDraft({ ...draft, currentState: draft.currentState.filter((_, i) => i !== idx) }, true)
  }

  const addRelation = () => {
    const next: EntryRelation[] = [...draft.relations, { kind: 'dependsOn', target: '', label: '' }]
    commitDraft({ ...draft, relations: next })
  }

  const updateRelation = (idx: number, patchRel: Partial<EntryRelation>) => {
    const next = draft.relations.map((r, i) => (i === idx ? { ...r, ...patchRel } : r))
    commitDraft({ ...draft, relations: next })
  }

  const removeRelation = (idx: number) => {
    commitDraft({ ...draft, relations: draft.relations.filter((_, i) => i !== idx) }, true)
  }

  const variants = draft.variants
  const safeVarA = Math.min(activeVarIdx, Math.max(0, variants.length - 1))
  const safeVarB = Math.min(compareVarIdx, Math.max(0, variants.length - 1))
  const varA = variants[safeVarA]
  const varB = variants[safeVarB]
  const varDiff =
    compareMode && draft.useHeadingVariants && varA && varB ? diffWordTokens(varA.text, varB.text) : null

  const updateVariant = (idx: number, patchVar: Partial<{ label: string; locus: string; text: string }>) => {
    const next = draft.variants.map((v, i) => (i === idx ? { ...v, ...patchVar } : v))
    commitDraft({ ...draft, variants: next })
  }

  const addVariant = () => {
    const num = draft.variants.length + 1
    const next = [
      ...draft.variants,
      { id: `v${num}`, label: `版本 ${num}`, locus: '', text: '' },
    ]
    commitDraft({ ...draft, useHeadingVariants: true, variants: next }, true)
    setActiveVarIdx(next.length - 1)
  }

  const removeVariant = (idx: number) => {
    if (draft.variants.length <= 2) return
    const next = draft.variants.filter((_, i) => i !== idx)
    commitDraft({ ...draft, variants: next }, true)
    setActiveVarIdx(Math.max(0, idx - 1))
  }

  const convertToMultiVariant = () => {
    const initialText = draft.body.trim()
    commitDraft(
      {
        ...draft,
        useHeadingVariants: true,
        variantIntro: '',
        variants: [
          { id: 'v1', label: '版本甲', locus: '', text: initialText },
          { id: 'v2', label: '版本乙', locus: '', text: '' },
        ],
      },
      true,
    )
    setActiveVarIdx(0)
    setCompareVarIdx(1)
  }

  const citationToken = draft.id.trim()
    ? /^[^\s#:\]]+$/.test(draft.id.trim())
      ? `[@${draft.id.trim()}]`
      : `[[${draft.id.trim()}|${draft.name.trim() || entityDoc.entry.name}]]`
    : `[[${draft.name.trim() || entityDoc.entry.name}]]`

  const preservedInfo = [
    entityDoc.unknownKeys.length > 0
      ? `${entityDoc.unknownKeys.length} 项自定义页首字段（${entityDoc.unknownKeys.slice(0, 4).join('、')}${entityDoc.unknownKeys.length > 4 ? '…' : ''}）`
      : '',
    entityDoc.hasComments ? 'YAML 注释' : '',
  ]
    .filter(Boolean)
    .join(' 与 ')

  return (
    <main className="panel workspace entity-workbench" aria-label="设定与原典编辑器">
      <div role="toolbar" aria-label="设定卡工具" className="toolbar entity-toolbar">
        <div className="indicators">
          {returnOrigin && bridge.navigateBack && (
            <button
              className="return-origin-btn"
              title={`返回「${returnOrigin.chapterTitle}」第 ${returnOrigin.line + 1} 段原选区`}
              onClick={() => bridge.navigateBack?.()}
            >
              <ArrowLeft />
              <span>返回原选区 · {returnOrigin.chapterTitle}</span>
            </button>
          )}
          <span className="entity-crumb">
            <strong>{draft.name || entityDoc.entry.name}</strong>
            <small>{entityDoc.entry.kind}</small>

          </span>
          <span className={'entity-save-pill' + (dirty ? ' is-dirty' : '')}>
            {dirty ? '未保存' : '已同步'}
          </span>
        </div>

        <div className="tools">
          {bridge.planRename && bridge.executeRename && (
            <button
              type="button"
              title="全书改名预览，支持逐处排除别名与同名歧义 (F2)"
              onClick={() => setRenameOpen(true)}
            >
              <PencilLine />
              <span>全书改名</span>
            </button>
          )}
          {bridge.canUndoRename && bridge.undoRename && (
            <button
              type="button"
              title="撤销上一次全书改名，还原所有改动文件"
              onClick={async () => {
                const res = await bridge.undoRename?.()
                if (res?.message) notify(res.message)
              }}
            >
              <Undo2 />
              <span>撤销改名</span>
            </button>
          )}
          <button
            title={`复制明确引用 ${citationToken}`}
            onClick={async () => {
              await bridge.copy(citationToken)
              notify(`已复制明确引用 ${citationToken}`)
            }}
          >
            <Copy />
            <span>复制引用</span>
          </button>
          {dirty && (
            <button
              title="还原为当前已同步版本"
              onClick={() => {
                clearTimeout(syncTimerRef.current)
                setDraft(cloneDraft(entityDoc.draft))
                notify('已还原未保存修改')
              }}
            >
              还原
            </button>
          )}
          <button
            className="primary entity-save-btn"
            title="保存设定卡 (Ctrl+S)"
            onClick={handleSave}
          >
            <Check />
            <span>保存</span>
          </button>
          <button
            hidden={bridge.native}
            aria-pressed={showRawSource}
            title={bridge.native ? '切换到 Markdown 源码' : '切换源码预览'}
            onClick={handleOpenSource}
          >
            <Source />
            <span>源码</span>
          </button>
        </div>
      </div>

      {bridge.conflict && (
        <div role="alert" className="sync-alert">
          <span>{bridge.conflict}</span>
          <button className="primary" onClick={handleOpenSource}>
            切换到源码
          </button>
          {bridge.reload && <button onClick={() => bridge.reload?.()}>重新载入</button>}
        </div>
      )}

      {!bridge.conflict && entityDoc.hasComplexHeader && (
        <div role="status" className="sync-alert recovery-alert">
          <span>当前页首包含 YAML 锚点、标签或复杂语法。保存页首改动时将自动拦截以防破坏，建议直接切换到源码修改。</span>
          <button onClick={handleOpenSource}>打开源码</button>
        </div>
      )}

      {showRawSource && !bridge.native && bridge.rawSource ? (
        <pre className="source entity-raw-source">{bridge.rawSource()}</pre>
      ) : (
        <div className="entity-layout">
          <div className="entity-form-pane">
            <section className="entity-card">
              <h3>基本信息</h3>
              <div className="entity-field-full">
                <label>
                  <span>名称</span>
                  <input
                    aria-label="名称"
                    value={draft.name}
                    onChange={(e) => commitDraft({ ...draft, name: e.target.value })}
                  />
                </label>
              </div>

              <div className="entity-grid-4">
                <label>
                  <span>类别</span>
                  <select
                    aria-label="类别"
                    value={draft.type}
                    onChange={(e) => commitDraft({ ...draft, type: e.target.value }, true)}
                  >
                    {TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>自定义标签</span>
                  <input
                    aria-label="自定义标签"
                    value={draft.kind}
                    placeholder="可选，如 剑修 / 原典"
                    onChange={(e) => commitDraft({ ...draft, kind: e.target.value })}
                  />
                </label>
                <label>
                  <span>状态</span>
                  <input
                    aria-label="状态"
                    value={draft.status}
                    placeholder="可选，如 存活 / 已核验"
                    onChange={(e) => commitDraft({ ...draft, status: e.target.value })}
                  />
                </label>
                <label>
                  <span>生效章节（防剧透）</span>
                  <input
                    aria-label="生效章节"
                    value={draft.availableFromChapter}
                    placeholder="如 ch-003"
                    onChange={(e) => commitDraft({ ...draft, availableFromChapter: e.target.value })}
                  />
                </label>
              </div>

              <label className="entity-field-full">
                <span>一句话提要</span>
                <input
                  aria-label="一句话提要"
                  value={draft.summary}
                  placeholder="悬停词条或快速检索时展示的简明说明"
                  onChange={(e) => commitDraft({ ...draft, summary: e.target.value })}
                />
              </label>

              <div className="entity-chips-block">
                <span>别名 / 称呼</span>
                <div className="chip-list">
                  {draft.aliases.map((alias, idx) => (
                    <span className="chip" key={`${alias}-${idx}`}>
                      {alias}
                      <button
                        type="button"
                        title={`移除别名「${alias}」`}
                        onClick={() => removeAlias(idx)}
                      >
                        <X />
                      </button>
                    </span>
                  ))}
                  <input
                    aria-label="添加别名"
                    className="chip-input"
                    value={aliasInput}
                    placeholder="输入别名后按回车添加"
                    onChange={(e) => setAliasInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return
                      if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
                        e.preventDefault()
                        addAlias()
                      }
                    }}
                    onBlur={addAlias}
                  />
                </div>
              </div>

              <details className="entry-options">
                <summary>引用规则与文件信息</summary>
                <div className="entity-grid-3">
                <label>
                  <span>唯一编号</span>
                  <input
                    aria-label="唯一编号"
                    value={draft.id}
                    placeholder="如 char-linfeng-1（用于 [@编号] 精确指向）"
                    onChange={(e) => commitDraft({ ...draft, id: e.target.value })}
                  />
                </label>
                <label>
                  <span>外文 / 原词</span>
                  <input
                    aria-label="外文或原词"
                    value={draft.originalTerm}
                    placeholder="可选，如 Transzendentale Apperzeption"
                    onChange={(e) => commitDraft({ ...draft, originalTerm: e.target.value })}
                  />
                </label>
                </div>
                {entityDoc.sourcePath && <p>文件位置　<code>{entityDoc.sourcePath}</code></p>}
                {preservedInfo && <p>保存时保留 {preservedInfo}。</p>}
              <label className="entity-check-row">
                <input
                  type="checkbox"
                  checked={draft.explicit}
                  onChange={(e) => commitDraft({ ...draft, explicit: e.target.checked }, true)}
                />
                <span>仅匹配 [@编号] 或 [[名称]]，不自动标记普通文字</span>
              </label>

              {!draft.explicit && (
                <div className="entity-chips-block">
                  <span>排除词</span>
                  <div className="chip-list">
                    {draft.excludePatterns.map((pat, idx) => (
                      <span className="chip" key={`${pat}-${idx}`}>
                        {pat}
                        <button
                          type="button"
                          title={`移除排除词「${pat}」`}
                          onClick={() => removeExclude(idx)}
                        >
                          <X />
                        </button>
                      </span>
                    ))}
                    <input
                      aria-label="添加排除词"
                      className="chip-input"
                      value={excludeInput}
                      placeholder="可选：包含该词时不触发高亮，回车添加"
                      onChange={(e) => setExcludeInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          addExclude()
                        }
                      }}
                      onBlur={addExclude}
                    />
                  </div>
                </div>
              )}
              </details>
            </section>

            <section className="entity-card">
              <div className="entity-card-head">
                <h3>当前状态</h3>
                <button type="button" onClick={addStateRow}>
                  <Plus />
                  添加属性
                </button>
              </div>
              {draft.currentState.length === 0 ? (
                <p className="empty-col">尚未记录状态属性（可添加如 realm 境界、health 伤势、location 位置）。</p>
              ) : (
                <div className="entity-kv-table">
                  {draft.currentState.map((row, idx) => (
                    <div className="entity-kv-row" key={idx}>
                      <input
                        aria-label={`属性名 ${idx + 1}`}
                        placeholder="键名（如 realm / health）"
                        value={row.key}
                        onChange={(e) => updateStateRow(idx, { key: e.target.value })}
                      />
                      <input
                        aria-label={`属性值 ${idx + 1}`}
                        placeholder="属性值"
                        value={row.value}
                        onChange={(e) => updateStateRow(idx, { value: e.target.value })}
                      />
                      <button type="button" title="删除该属性" onClick={() => removeStateRow(idx)}>
                        <X />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="entity-card">
              <div className="entity-card-head">
                <h3>关联与论证</h3>
                <button type="button" onClick={addRelation}>
                  <Plus />
                  添加关系
                </button>
              </div>
              <datalist id="nc-entity-targets">
                {entries.map((e, i) => (
                  <option key={`${e.sourcePath ?? e.id ?? e.name}-${i}`} value={e.id ?? e.name}>
                    {e.name}（{e.kind}）
                  </option>
                ))}
              </datalist>
              {draft.relations.length === 0 ? (
                <p className="empty-col">尚无显式记录的关系。仅此处记录的关系会展示为因果或论证依赖。</p>
              ) : (
                <div className="entity-rel-table">
                  {draft.relations.map((rel, idx) => (
                    <div className="entity-rel-row" key={idx}>
                      <select
                        aria-label={`关系类型 ${idx + 1}`}
                        value={rel.kind}
                        onChange={(e) => updateRelation(idx, { kind: e.target.value as RelationKind })}
                      >
                        {RELATION_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <input
                        aria-label={`目标词条 ${idx + 1}`}
                        list="nc-entity-targets"
                        placeholder="目标编号或名称"
                        value={rel.target}
                        onChange={(e) => updateRelation(idx, { target: e.target.value })}
                      />
                      <input
                        aria-label={`关系说明 ${idx + 1}`}
                        placeholder="可选说明"
                        value={rel.label ?? ''}
                        onChange={(e) => updateRelation(idx, { label: e.target.value })}
                      />
                      <button type="button" title="移除关系" onClick={() => removeRelation(idx)}>
                        <X />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="entity-card">
              <div className="entity-card-head">
                <h3>
                  故事时间线
                  <small>按故事时间与剧情线隔离人物状态、知情秘密与物品</small>
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    const list = draft.timeline ?? []
                    const nextEv: EntityTimelineEvent = {
                      id: `ev-${String(list.length + 1).padStart(3, '0')}`,
                      kind: 'state',
                      chapter: 'ch-001',
                      summary: '',
                    }
                    commitDraft({ ...draft, timeline: [...list, nextEv] }, true)
                  }}
                >
                  <Plus />
                  新增时间线节点
                </button>
              </div>
              {(draft.timeline ?? []).length === 0 ? (
                <p className="entity-hint">暂无动态时间线记录。添加后，悬停卡与改稿上下文将严格按故事时间与当前剧情线还原。</p>
              ) : (
                <div className="entity-timeline-list">
                  {(draft.timeline ?? []).map((ev, idx) => {
                    const updateEv = (patchEv: Partial<EntityTimelineEvent>, immediate = false) => {
                      const nextList = (draft.timeline ?? []).map((item, i) =>
                        i === idx ? { ...item, ...patchEv } : item,
                      )
                      commitDraft({ ...draft, timeline: nextList }, immediate)
                    }
                    return (
                      <div className="entity-timeline-item" key={`${ev.id}-${idx}`}>
                        <div className="entity-grid-4">
                          <label>
                            <span>事件类型</span>
                            <select
                              aria-label={`时间线类型 ${idx + 1}`}
                              value={ev.kind}
                              onChange={(e) => updateEv({ kind: e.target.value as EntityTimelineKind }, true)}
                            >
                              {TIMELINE_KIND_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            <span>来源章节</span>
                            <input
                              aria-label={`时间线章节 ${idx + 1}`}
                              placeholder="如 ch-003"
                              value={ev.chapter ?? ''}
                              onChange={(e) => updateEv({ chapter: e.target.value || undefined })}
                            />
                          </label>
                          <label>
                            <span>故事时间 (数值)</span>
                            <input
                              aria-label={`时间线故事时间 ${idx + 1}`}
                              placeholder="可选，如 -30 或 10"
                              value={ev.storyTime === undefined ? '' : String(ev.storyTime)}
                              onChange={(e) => {
                                const raw = e.target.value.trim()
                                const num = raw === '' ? undefined : Number(raw)
                                updateEv({
                                  storyTime: num !== undefined && Number.isFinite(num) ? num : undefined,
                                })
                              }}
                            />
                          </label>
                          <label>
                            <span>所属剧情线</span>
                            <input
                              aria-label={`时间线剧情线 ${idx + 1}`}
                              placeholder="留空=全部，或 main / story/..."
                              value={ev.branch ?? ''}
                              onChange={(e) => updateEv({ branch: e.target.value || undefined })}
                            />
                          </label>
                        </div>
                        <div className="entity-grid-3">
                          <label>
                            <span>事件/状态摘要</span>
                            <input
                              aria-label={`时间线摘要 ${idx + 1}`}
                              placeholder="如 左臂中寒毒 / 得知玉简来历 / 获得法宝"
                              value={ev.summary}
                              onChange={(e) => updateEv({ summary: e.target.value })}
                            />
                          </label>
                          <label>
                            <span>防穿帮关键词（可选）</span>
                            <input
                              aria-label={`时间线关键词 ${idx + 1}`}
                              placeholder="如 青莲剑穗（提前出现将提示）"
                              value={ev.keyword ?? ''}
                              onChange={(e) => updateEv({ keyword: e.target.value || undefined })}
                            />
                          </label>
                          <label>
                            <span>状态键值对（键=值；分隔）</span>
                            <input
                              aria-label={`时间线状态 ${idx + 1}`}
                              placeholder="如 境界=筑基初期；伤势=左臂寒毒"
                              value={formatFieldsInline(ev.fields)}
                              onChange={(e) => updateEv({ fields: parseFieldsInline(e.target.value) })}
                            />
                          </label>
                        </div>
                        <div className="entity-timeline-foot">
                          <small>
                            编号 <code>{ev.id}</code>
                            {!ev.chapter && ev.storyTime === undefined && ' · 缺少章节与故事时间（将标为待核实）'}
                          </small>
                          <button
                            type="button"
                            className="quiet-link"
                            onClick={() =>
                              commitDraft(
                                { ...draft, timeline: (draft.timeline ?? []).filter((_, i) => i !== idx) },
                                true,
                              )
                            }
                          >
                            移除节点
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>

            <section className="entity-card">
              <div className="entity-card-head">
                <h3>{draft.useHeadingVariants ? '多版本原典正文 (## 分节)' : '详细档案与正文'}</h3>
                <div className="entity-card-actions">
                  {draft.useHeadingVariants && !entityDoc.variantsInFrontmatter ? (
                    <>
                      <button
                        type="button"
                        aria-pressed={compareMode}
                        onClick={() => setCompareMode(!compareMode)}
                      >
                        <Difference />
                        {compareMode ? '返回编辑' : '两版对照'}
                      </button>
                      <button type="button" onClick={addVariant}>
                        <Plus />
                        新增版本
                      </button>
                    </>
                  ) : (
                    !entityDoc.variantsInFrontmatter && (
                      <button type="button" onClick={convertToMultiVariant}>
                        <Layers />
                        转为多版本分节
                      </button>
                    )
                  )}
                </div>
              </div>

              {entityDoc.variantsInFrontmatter && (
                <p className="entity-hint">
                  当前词条的多版本数据保存在 YAML 页首 <code>variants</code> 中，请在源码视图中编辑版本字段。
                </p>
              )}

              {draft.useHeadingVariants && !entityDoc.variantsInFrontmatter ? (
                compareMode && varA && varB && varDiff ? (
                  <div className="variant-compare entity-variant-compare">
                    <div className="variant-col">
                      <header>
                        <select
                          aria-label="左侧对照版本"
                          value={safeVarA}
                          onChange={(e) => setActiveVarIdx(Number(e.target.value))}
                        >
                          {variants.map((v, i) => (
                            <option key={i} value={i}>
                              {v.label}
                            </option>
                          ))}
                        </select>
                      </header>
                      <p>
                        {varDiff
                          .filter((t) => t.kind !== 'insert')
                          .map((tok, i) =>
                            tok.kind === 'delete' ? (
                              <mark className="diff-del" key={i}>
                                {tok.text}
                              </mark>
                            ) : (
                              <span key={i}>{tok.text}</span>
                            ),
                          )}
                      </p>
                    </div>
                    <div className="variant-col">
                      <header>
                        <select
                          aria-label="右侧对照版本"
                          value={safeVarB}
                          onChange={(e) => setCompareVarIdx(Number(e.target.value))}
                        >
                          {variants.map((v, i) => (
                            <option key={i} value={i}>
                              {v.label}
                            </option>
                          ))}
                        </select>
                      </header>
                      <p>
                        {varDiff
                          .filter((t) => t.kind !== 'delete')
                          .map((tok, i) =>
                            tok.kind === 'insert' ? (
                              <mark className="diff-ins" key={i}>
                                {tok.text}
                              </mark>
                            ) : (
                              <span key={i}>{tok.text}</span>
                            ),
                          )}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="entity-variants-editor">
                    <label className="entity-field-full">
                      <span>导言概述（可选，置于首个 ## 之前）</span>
                      <textarea
                        rows={2}
                        aria-label="多版本导言"
                        value={draft.variantIntro}
                        onChange={(e) => commitDraft({ ...draft, variantIntro: e.target.value })}
                      />
                    </label>
                    <div className="variant-strip">
                      {variants.map((v, i) => (
                        <button
                          key={i}
                          type="button"
                          aria-pressed={safeVarA === i}
                          onClick={() => setActiveVarIdx(i)}
                        >
                          {v.label || `版本 ${i + 1}`}
                        </button>
                      ))}
                    </div>
                    {varA && (
                      <div className="entity-variant-form">
                        <div className="entity-grid-3">
                          <label>
                            <span>版本标题</span>
                            <input
                              aria-label="版本标题"
                              value={varA.label}
                              onChange={(e) => updateVariant(safeVarA, { label: e.target.value })}
                            />
                          </label>
                          <label>
                            <span>典籍定位 / 出处 (可选)</span>
                            <input
                              aria-label="典籍定位"
                              value={varA.locus ?? ''}
                              placeholder="如 KrV B131 或 断桥听雪"
                              onChange={(e) => updateVariant(safeVarA, { locus: e.target.value })}
                            />
                          </label>
                          {variants.length > 2 && (
                            <div className="entity-var-remove">
                              <button type="button" onClick={() => removeVariant(safeVarA)}>
                                移除此版本
                              </button>
                            </div>
                          )}
                        </div>
                        <textarea
                          rows={6}
                          aria-label="版本正文"
                          value={varA.text}
                          onChange={(e) => updateVariant(safeVarA, { text: e.target.value })}
                        />
                      </div>
                    )}
                  </div>
                )
              ) : (
                <textarea
                  className="entity-body-textarea"
                  rows={8}
                  aria-label="词条详细正文"
                  placeholder="在此记录人物经历、设定细则、文献摘录或考据说明（支持 Markdown）…"
                  value={draft.body}
                  onChange={(e) => commitDraft({ ...draft, body: e.target.value })}
                />
              )}
            </section>

            {entityDoc.entry.dataBindings && entityDoc.entry.dataBindings.length > 0 && (
              <section className="entity-card">
                <h3>关联实验数据绑定</h3>
                <div className="tray-data">
                  {entityDoc.entry.dataBindings.map((b, i) => (
                    <div key={i} className="data-row">
                      <div className="data-meta">
                        <strong>{b.label ?? b.key}</strong>
                        <small>
                          <code>{b.file}</code> · <code>{b.key}</code>
                        </small>
                      </div>
                      <div className="data-val">
                        <span className="live-value">
                          {b.liveValue ?? b.value ?? '未读取'}
                          {b.unit ? ' ' + b.unit : ''}
                        </span>
                        {bridge.openFile && (
                          <button type="button" className="quiet-link" onClick={() => bridge.openFile?.(b.file)}>
                            打开数据
                            <ArrowUpRight />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>

          <aside className="entity-refs-pane" aria-label="全书引用反查与关联线索">
            <section className="entity-card">
              <div className="entity-card-head">
                <h3>
                  全书引用反查
                  <small>
                    {report.chapterCount} 章 · {report.totalHits} 处
                  </small>
                </h3>
                {bridge.refreshReferences && (
                  <button type="button" onClick={() => bridge.refreshReferences?.()}>
                    刷新
                  </button>
                )}
              </div>

              <div className="ref-filter-pills" role="group" aria-label="引用筛选">
                <button aria-pressed={refFilter === 'all'} onClick={() => setRefFilter('all')}>
                  全部 ({report.totalHits})
                </button>
                <button aria-pressed={refFilter === 'explicit'} onClick={() => setRefFilter('explicit')}>
                  明确引用 ({explicitCount})
                </button>
                {ambiguousCount > 0 && (
                  <button aria-pressed={refFilter === 'ambiguous'} onClick={() => setRefFilter('ambiguous')}>
                    同名待确认 ({ambiguousCount})
                  </button>
                )}
              </div>

              {filteredGroups.length === 0 ? (
                <p className="empty-col">当前书稿正文中暂无命中记录。</p>
              ) : (
                <div className="ref-volume-list">
                  {filteredGroups.map((vol) => (
                    <div key={vol.volume} className="ref-volume-group">
                      <h4 className="ref-volume-title">
                        <span>{vol.volume}</span>
                        <small>{vol.hitCount} 处</small>
                      </h4>
                      {vol.chapters.map((ch) => (
                        <div key={ch.sourcePath} className="ref-chapter-group">
                          <div className="ref-chapter-head">
                            <strong>{ch.chapterTitle}</strong>
                            <small>{ch.hits.length} 处</small>
                          </div>
                          <div className="ref-hit-list">
                            {ch.hits.map((hit, idx) => (
                              <button
                                key={`${hit.line}-${hit.start}-${idx}`}
                                type="button"
                                className="logic-item mention ref-hit-row"
                                onClick={() =>
                                  bridge.jump?.({
                                    id: hit.chapterId,
                                    sourcePath: hit.sourcePath,
                                    line: hit.line,
                                    fromOffset: hit.start,
                                    toOffset: hit.start + hit.length,
                                  })
                                }
                              >
                                <span className="ref-hit-meta">
                                  <b>¶{String(hit.line + 1).padStart(2, '0')}</b>
                                  {hit.explicit && <em className="ref-tag explicit">明确引用</em>}
                                  {hit.ambiguous && <em className="ref-tag ambiguous">同名</em>}
                                  {hit.locator && <em className="ref-tag">{hit.locator}</em>}
                                </span>
                                <small>{hit.excerpt}</small>
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="entity-card">
              <h3>关联词条与同段共现</h3>
              {report.logicChain.hasCycle && (
                <div className="logic-cycle-alert">
                  <Issue />
                  检测到依赖环路
                </div>
              )}
              {report.logicChain.upstream.length +
                report.logicChain.downstream.length +
                report.logicChain.conflicts.length >
                0 && (
                <div className="entity-link-group">
                  <h4>明确关系</h4>
                  {[
                    ...report.logicChain.upstream,
                    ...report.logicChain.downstream,
                    ...report.logicChain.conflicts,
                  ].map((node, i) => (
                    <button
                      key={i}
                      type="button"
                      className={'logic-item' + (node.kind === 'contradicts' ? ' conflict' : '')}
                      disabled={node.entryIndex === null}
                      onClick={() => node.entryIndex !== null && bridge.openDefinition?.(node.entryIndex)}
                    >
                      <strong>{node.label}</strong>
                      <small>{node.detail ?? relationLabel(node.kind)}</small>
                    </button>
                  ))}
                </div>
              )}
              <div className="entity-link-group">
                <h4>同段共现线索 ({report.logicChain.cooccurrences?.length ?? 0})</h4>
                {(report.logicChain.cooccurrences?.length ?? 0) === 0 ? (
                  <p className="empty-col">暂无同段共现词条</p>
                ) : (
                  report.logicChain.cooccurrences!.map((co, i) => (
                    <button
                      key={i}
                      type="button"
                      className="logic-item cooccur"
                      disabled={co.entryIndex === null}
                      onClick={() => co.entryIndex !== null && bridge.openDefinition?.(co.entryIndex)}
                    >
                      <strong>{co.label}</strong>
                      <small>{co.detail}（仅共现线索）</small>
                    </button>
                  ))
                )}
              </div>
            </section>
          </aside>
        </div>
      )}

      {renameOpen && bridge.planRename && bridge.executeRename && (
        <Dialog close={() => setRenameOpen(false)} sheet="wide" title="全书改名">
          <RenameModal
            entries={entries}
            initialEntryIndex={Math.max(0, report.entryIndex)}
            planRename={bridge.planRename}
            executeRename={bridge.executeRename}
            onClose={() => setRenameOpen(false)}
            notify={notify}
          />
        </Dialog>
      )}
    </main>
  )
}
