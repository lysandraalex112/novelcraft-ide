import { useMemo, useState } from 'react'
import type { DataBridge, DataUsageSyncPayload } from './bridge/hostBridge'
import { ArrowUpRight, Check, Data, Issue, Search, Source } from './symbols'

export function DataWorkbench({
  bridge,
  notify,
}: {
  bridge: DataBridge
  epoch: number
  notify(msg: string): void
}) {
  const { model, filterFile } = bridge
  const [selectedFile, setSelectedFile] = useState<string>(filterFile ?? '')
  const [statusFilter, setStatusFilter] = useState<'all' | 'drift' | 'aligned'>('all')
  const [query, setQuery] = useState('')
  const [preview, setPreview] = useState<DataUsageSyncPayload>()

  const inScope = useMemo(() => selectedFile
    ? model.metrics.filter(m => m.file === selectedFile)
    : model.metrics, [model.metrics, selectedFile])
  const visibleMetrics = useMemo(() => {
    const q = query.trim().toLowerCase()
    return inScope.filter((m) => {
      if (statusFilter === 'drift' && m.driftCount === 0) return false
      if (statusFilter === 'aligned' && m.driftCount > 0) return false
      if (q) {
        const hay = `${m.label} ${m.key} ${m.file} ${m.entryName} ${m.generatedBy ?? ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [inScope, statusFilter, query])

  const hasMetrics = model.metrics.length > 0
  const scope = filterFile ?? '全书'
  return (
    <main className="panel workspace entity-workbench data-workbench" aria-label="实验数据工作台">
      <div role="toolbar" aria-label="数据核对工具" className="toolbar entity-toolbar">
        <div className="indicators">
          <span className="entity-crumb">
            <Data />
            <strong title={scope}>实验数据 · {scope}</strong>
            {hasMetrics && <small>{model.totalDrifts} 处待核对</small>}
          </span>
        </div>
        <div className="tools">
          {bridge.openSource && !bridge.native && (
            <button title="查看数据源码" onClick={bridge.openSource}><Source /><span>源码</span></button>
          )}
          {filterFile && bridge.openAllData && <button onClick={bridge.openAllData}>全部数据</button>}
          {bridge.reload && <button title="刷新数据与引用" onClick={() => bridge.reload?.()}>刷新</button>}
        </div>
      </div>

      <div className="data-metrics-scroll">
      {hasMetrics && <>
      <div className="data-filter-bar">
        {model.files.length > 1 && !filterFile && (
          <select aria-label="筛选数据文件" value={selectedFile} onChange={e => setSelectedFile(e.target.value)}>
            <option value="">全部文件 ({model.files.length})</option>
            {model.files.map(f => <option key={f.path} value={f.path}>{f.path}</option>)}
          </select>
        )}
        <div className="ref-filter-pills" role="group" aria-label="筛选指标状态">
          <button
            type="button"
            aria-pressed={statusFilter === 'all'}
            onClick={() => setStatusFilter('all')}
          >
            全部指标 ({inScope.length})
          </button>
          <button
            type="button"
            aria-pressed={statusFilter === 'drift'}
            onClick={() => setStatusFilter('drift')}
          >
            待核对 ({inScope.filter((m) => m.driftCount > 0).length})
          </button>
          <button
            type="button"
            aria-pressed={statusFilter === 'aligned'}
            onClick={() => setStatusFilter('aligned')}
          >
            已对齐 ({inScope.filter((m) => m.driftCount === 0).length})
          </button>
        </div>
        <label className="workbench-search">
          <Search />
          <input
            type="search"
            aria-label="筛选指标名称、键名或脚本"
            placeholder="筛选指标名、键名、文件或脚本…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      </>}
      {!hasMetrics ? (
        <section className="binding-help">
          <h2>{filterFile ? '这份文件还没有绑定指标' : '尚未绑定实验数据'}</h2>
          <p>绑定指标后，可以在这里核对正文中的数值，跳到引用它的段落。</p>
          <details>
            <summary>查看绑定方法</summary>
            <ol>
              <li>把 JSON 或 CSV 结果文件放进书稿的 <code>results/</code> 目录。</li>
              <li>打开对应词条的源码，在页首用 <code>dataFile</code> 指定文件，用 <code>dataKey</code> 指定指标键名。</li>
              <li>保存词条文件，回到这里刷新。</li>
            </ol>
          </details>
          {!bridge.native && <p>想试一试？在左侧书名菜单切换到学术示例，再打开实验数据。</p>}
        </section>
      ) : visibleMetrics.length === 0 ? (
        <div role="status" className="binding-help">
          没有符合条件的指标。
          <button className="quiet-link" onClick={() => {setQuery(''); setSelectedFile(filterFile ?? ''); setStatusFilter('all')}}>清除筛选</button>
        </div>
      ) : (
          visibleMetrics.map((metric) => (
            <article
              key={metric.id}
              className={'data-metric-card' + (metric.driftCount > 0 ? ' is-drifted' : '')}
            >
              <header className="data-metric-head">
                <div>
                  <div className="data-metric-title">
                    <strong>{metric.label}</strong>
                    <span className="entity-badge">{metric.entryName}</span>
                    {metric.driftCount > 0 ? (
                      <span className="data-status-pill is-drift">
                        <Issue />
                        {metric.driftCount} 处差异
                      </span>
                    ) : (
                      <span className="data-status-pill is-aligned">
                        <Check />
                        数值一致
                      </span>
                    )}
                  </div>
                  <details className="data-metric-meta"><summary>查看数据来源</summary>
                    数据来源：<code>{metric.file}#{metric.key}</code>
                    {metric.formula ? ` · 派生公式：${metric.formula}` : ''}
                    {metric.resolvedInputs && Object.keys(metric.resolvedInputs).length > 0
                      ? ` · 输入：${Object.entries(metric.resolvedInputs).map(([k, v]) => `${k}=${v}`).join(', ')}`
                      : ''}
                    {metric.tolerance !== undefined ? ` · 容差 ±${metric.tolerance}` : ''}
                    {metric.generatedBy ? ` · 生成脚本 ${metric.generatedBy}` : ''}
                  </details>
                  {metric.missingInputs && metric.missingInputs.length > 0 && (
                    <p role="alert" className="data-usage-empty">
                      缺少计算依赖（{metric.missingInputs.join('、')}），仅报告源值变化，未自动重算。
                    </p>
                  )}
                  {metric.excludedUsages && metric.excludedUsages.length > 0 && (
                    <details className="data-metric-meta">
                      <summary>已排除 {metric.excludedUsages.length} 处人物台词或近似描述（不自动入选更新预览）</summary>
                      {metric.excludedUsages.map((ex, i) => (
                        <div key={i}>
                          <small>
                            {ex.chapterTitle} · 第 {ex.line + 1} 段（{ex.reason === 'dialogue' ? '人物台词' : ex.reason === 'approx' ? '近似描述' : '未显式绑定'}）
                          </small>
                          <p>{ex.excerpt}</p>
                        </div>
                      ))}
                    </details>
                  )}
                </div>
                <div className="data-metric-value">
                  <small>{metric.liveValue != null ? '文件数值' : '预期值'}</small>
                  <strong>
                    {metric.liveValue ?? metric.expectedValue ?? '未读取'}
                    {metric.unit ? ` ${metric.unit}` : ''}
                  </strong>
                  {metric.generatedBy && (
                    <button
                      type="button"
                      className="quiet-link"
                      onClick={() => {
                        if (bridge.openFile) bridge.openFile(metric.generatedBy!)
                        else notify(`生成脚本：${metric.generatedBy}`)
                      }}
                    >
                      打开生成脚本
                      <ArrowUpRight />
                    </button>
                  )}
                </div>
              </header>

              {metric.usages.length === 0 ? (
                <p className="data-usage-empty">当前尚无正文引用此指标数值。</p>
              ) : (
                <div className="data-usage-list">
                  {metric.usages.map((usage, uIdx) => (
                    <div
                      key={`${usage.sourcePath}:${usage.line}:${usage.start}:${uIdx}`}
                      className={'data-usage-row' + (usage.drifted ? ' is-drifted' : '')}
                    >
                      <div className="data-usage-info">
                        <div className="data-usage-loc">
                          <strong title={usage.sourcePath}>{usage.chapterTitle}</strong>
                          <small>
                            第 {usage.line + 1} 段
                          </small>
                          <span className={'data-usage-tag' + (usage.drifted ? ' is-drift' : ' is-ok')}>
                            {usage.drifted ? `正文 ${usage.foundText} 与来源不符` : `已对齐 ${usage.foundText}`}
                          </span>
                        </div>
                        <p className="data-usage-excerpt">{usage.excerpt}</p>
                      </div>
                      <div className="data-usage-actions">
                        <button
                          type="button"
                          onClick={() =>
                            bridge.jump({
                              id: usage.chapterId,
                              sourcePath: usage.sourcePath,
                              line: usage.line,
                              fromOffset: usage.start,
                              toOffset: usage.end,
                            })
                          }
                        >
                          跳转正文
                          <ArrowUpRight />
                        </button>
                        {usage.preview ? (
                          <button type="button" aria-expanded={preview === usage.preview}
                            onClick={() => setPreview(preview === usage.preview ? undefined : usage.preview)}>
                            {preview === usage.preview ? '保留原文' : '预览修改'}
                          </button>
                        ) : usage.drifted && <small>请核对来源后手动修改</small>}
                      </div>
                      {preview && preview === usage.preview && (
                        <section className="data-change-preview" aria-label="数值修改预览">
                          <small>{metric.entryName} · {metric.file} · {metric.key}</small>
                          <p>{preview.paragraph.slice(0, preview.start)}
                            <del>{preview.expectedText}</del>{' '}<ins>{preview.replacement}</ins>
                            {preview.paragraph.slice(preview.end)}</p>
                          <div className="data-usage-actions">
                            <button type="button" className="primary" onClick={() => {
                              setPreview(undefined)
                              notify(bridge.syncUsage(preview).message)
                            }}>
                              <Check />只改这一处
                            </button>
                            <small>{bridge.native ? '只修改编辑器，核对后自行保存。' : '仅修改本机示例。'}</small>
                          </div>
                        </section>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </article>
          ))
        )}
      </div>
    </main>
  )
}
