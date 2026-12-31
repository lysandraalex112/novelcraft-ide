import { useState } from 'react'
import {
  importKinds, resolveImportPlan, type ImportChoices, type ImportFilePreview, type ImportKind, type ImportPlanPreview,
} from '../../core/src/importPlan'
import { Check, ChevronDown } from './symbols'
import { Storage, TavernButton, Toggle, type SetupTools } from './setup/SetupControls'
import { Folder } from './setup/SetupSchematics'

const names: Record<ImportKind, string> = {
  chapters: '正文', world: '设定', outline: '大纲', tavern: '酒馆卡', sources: '参考资料', results: '结果表', skip: '略过',
}
const number = (n: number) => n.toLocaleString('zh-CN')

export type ImportForm = { id: string; sourceId: string; title: string; choices: ImportChoices }
export function importForm(preview?: ImportPlanPreview, previous?: ImportForm): ImportForm {
  const id = preview?.id ?? '', sourceId = preview?.sourceId ?? ''
  if (preview && previous?.sourceId === sourceId) {
    if (id === previous.id) return previous
    // Preserve local edits across a rescan. Never promote a request to a different kind of analysis.
    const files = new Map(preview.files.map(f => [f.id, f]))
    const overrides = previous.choices.overrides.filter(o => files.get(o.id)?.choices.includes(o.kind))
    const { audit } = resolveImportPlan(preview, overrides)
    return { ...previous, id, choices: { ...previous.choices, overrides,
      bgExtractWorld: previous.choices.bgExtractWorld && !audit,
      bgAuditLoreDrift: previous.choices.bgAuditLoreDrift && audit,
    } }
  }
  return { id, sourceId, title: preview?.title ?? '', choices: {
    onlyProse: false, skeleton: true, bgExtractWorld: false, bgAuditLoreDrift: false, overrides: [], followHabits: true,
  } }
}

function FileChoices({ files, choose }: { files: ImportFilePreview[]; choose(file: ImportFilePreview, kind: ImportKind): void }) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const selected = query ? files.filter(f => f.name.toLowerCase().includes(query.toLowerCase().trim())) : files
  const start = Math.min(page, Math.max(0, Math.ceil(selected.length / 10) - 1)) * 10
  return <details className="v5-detail v5-file-list">
    <summary>核对文件归类（{files.length}）<ChevronDown/></summary>
    <div className="v5-block">
      {files.length > 10 && <div className="v5-spread">
        <input type="search" aria-label="查找文稿" placeholder="查找文件…" value={query} onChange={e => { setQuery(e.target.value); setPage(0) }}/>
        <div className="v5-row">{start > 0 && <button onClick={() => setPage(page - 1)}>上一组</button>}
          <small>{start + 1} – {Math.min(start + 10, selected.length)} / {selected.length}</small>
          {start + 10 < selected.length && <button onClick={() => setPage(page + 1)}>下一组</button>}
        </div>
      </div>}
      {!selected.length && <small>未找到符合条件的文件。</small>}
      {selected.slice(start, start + 10).map(file => <div key={file.id} className="v5-file">
        <span>{file.name}</span><small>{file.encoding.toUpperCase()}</small>
        <select aria-label={'归类 ' + file.name} value={file.kind} onChange={e => choose(file, e.target.value as ImportKind)}>
          {file.choices.map(kind => <option key={kind} value={kind}>{names[kind]}</option>)}
        </select>
      </div>)}
    </div>
  </details>
}

function Mapping({ files, chapters }: { files: ImportFilePreview[]; chapters: number }) {
  const summary: Record<ImportKind, string> = {
    chapters: 'chapters/vol-01/ch-0001' + (chapters > 1 ? '…' + String(chapters).padStart(4, '0') : '') + '.md',
    world: 'world/ · 按人名或标题整理，疑难处保留合卷',
    tavern: 'world/ · 角色卡与世界书',
    outline: 'plots/outline.md',
    sources: 'sources/',
    results: 'results/',
    skip: '留在原处',
  }
  return <section className="v5-block v5-mapping" aria-label="迁入映射">
    {importKinds.map(kind => {
      const group = files.filter(f => f.kind === kind)
      if (!group.length) return null
      const single = group.length === 1
      return <div key={kind} data-map={kind}>
        <span>{single ? group[0].name : number(group.length) + ' 份' + names[kind]}</span>
        <span aria-hidden>→</span><code>{summary[kind]}{kind === 'outline' && !single && ' 等 ' + group.length + ' 份'}</code>
        <small className="v5-pass">{kind === 'chapters' ? number(chapters) + ' 章' : kind === 'outline' ? '保留原文' : names[kind]}</small>
      </div>
    })}
  </section>
}

function CheckRow({ label, hint, on, select }: { label: string; hint: string; on: boolean; select(): void }) {
  return <button className="v5-choice" type="button" role="checkbox" aria-checked={on} aria-label={label} onClick={select}>
    <i aria-hidden="true">{on && <Check/>}</i><span><strong>{label}</strong><small>{hint}</small></span>
  </button>
}

export function ImportWorkbench({ tools, form, update, first, configure }: {
  tools: SetupTools; form: ImportForm; update(form: ImportForm): void; first: boolean; configure(): void
}) {
  const { value, state, send } = tools
  const scholar = value.persona === 'scholar' || value.creativeMode === 'hybrid'
  const preview = state.importResult?.preview
  const { choices } = form
  const computed = preview && resolveImportPlan(preview, choices.overrides)
  const files = computed?.files ?? []
  const habits = computed?.habits
  const full = computed?.full
  const audit = computed?.audit
  const unavailable = value.channel === 'offline' || value.ticketPolicy === 'localOnly' || (value.channel === 'custom'
    ? state.modelStatus.includes('未启用') : !state.subscription)
  const set = (patch: Partial<ImportChoices>) => update({ ...form, choices: { ...choices, ...patch } })
  function choose(file: ImportFilePreview, kind: ImportKind) {
    const overrides = choices.overrides.filter(o => o.id !== file.id)
    if (preview?.files.find(f => f.id === file.id)?.kind !== kind) overrides.push({ id: file.id, kind })
    set({ overrides, bgAuditLoreDrift: false, bgExtractWorld: false })
  }
  const studyChange = state.importResult && state.importResult.scholar !== scholar
  const quote = habits?.quoteStyle === 'corner' ? '「」直角引号' : habits?.quoteStyle === 'curly' ? '“ ” 弯引号' : ''
  return <div className="v5-stack v5-import" data-scene={!preview ? 'empty' : full ? 'B' : 'A'}>
    {!preview && <div className="v5-intro">
      <h1>先看看手头的书稿</h1>
      <p>选择小说文件夹或几份文稿。墨枢会在本机辨认章节、设定与大纲，原件留在原处。</p>
    </div>}
    <section className="v5-block v5-spread v5-source" aria-label="原稿">
      <div className="v5-source-name"><span><Folder file={!!preview && !full}/></span>
        <div><strong>{preview?.name ?? '选择原稿'}</strong>
          <small>{habits && preview ? [
            number(habits.chapters) + ' 章', number(habits.words) + ' 字', '平均每章 ' + number(habits.average) + ' 字', quote,
            preview.skipped ? '略过 ' + preview.skipped + ' 份未识别文件' : '',
          ].filter(Boolean).join(' · ') : '支持 TXT、Markdown 和酒馆角色卡'}</small>
        </div>
      </div>
      <div className="v5-row">
        <button className="v5-tonal" data-browse="importFolder" onClick={() => send({ type: 'browsePath', target: 'importFolder', scholar })}><Folder/>选择小说文件夹…</button>
        <button className="v5-tonal" data-browse="importFiles" onClick={() => send({ type: 'browsePath', target: 'importFiles', scholar })}><Folder file/>选择 TXT / MD…</button>
      </div>
    </section>
    {preview && habits && <>
      <div className="v5-spread v5-import-title">
        <label>迁入后的书名<input aria-label="迁入后的书名" maxLength={100} value={form.title} onChange={e => update({ ...form, title: e.target.value })}/></label>
        <Toggle label={quote || habits.indent !== undefined ? '沿用原稿的引号与缩进' : '沿用原稿排版'}
          checked={choices.followHabits} set={followHabits => set({ followHabits })}/>
        <button onClick={() => send({ type: 'importInspect', scholar })}>{studyChange ? '按新设置重新检查' : '重新检查'}</button>
      </div>
      <div className="v5-import-group">
        <strong>{full ? '本机整理文件 · 保留原有设定与大纲' : '只有正文，接下来怎么整理？'}</strong>
        {full && !choices.onlyProse && <Mapping files={files} chapters={habits.chapters}/>}
        <div className="v5-spread">
          <FileChoices files={files} choose={choose}/>
          <TavernButton tools={tools}/>
        </div>
      </div>
      <div className="v5-checks">
        {unavailable ? <div className="v5-spread">
          <small>先在本机迁入。以后可从「核对与补提设定」交给助手。</small>
          <button className="v5-outline" onClick={configure}>{first ? '继续设置' : '选择助手'}</button>
        </div> : <CheckRow label={audit ? '让助手核对旧设定与末三章' : '让助手通读正文，整理待确认的设定'}
          hint={audit ? '只列出前后可能矛盾的地方，由你判断。发送前会单独确认。' : '确认后在后台分批整理。可同时手建卡片，助手不会覆盖你的改动。'}
          on={audit ? choices.bgAuditLoreDrift : choices.bgExtractWorld}
          select={() => set({ onlyProse: false, bgAuditLoreDrift: !!audit && !choices.bgAuditLoreDrift, bgExtractWorld: !audit && !choices.bgExtractWorld })}/>}
        {(!computed?.hasWorld || !files.some(f => f.kind === 'outline')) &&
          <CheckRow label="同时备好空白角色卡与大纲骨架" hint="只补缺少的部分，已有卡片和大纲照原样保留。" on={choices.skeleton}
            select={() => set({ onlyProse: false, skeleton: !choices.skeleton })}/>}
        <CheckRow label="只迁入正文" hint="不建卡，不带入设定和大纲，也不发送给助手。" on={choices.onlyProse}
          select={() => set({ onlyProse: !choices.onlyProse, skeleton: false, bgExtractWorld: false, bgAuditLoreDrift: false })}/>
      </div>
      {!habits.chapters && <p role="alert">请在文件归类中至少选一份正文。</p>}
    </>}
    {!first && <Storage tools={tools} title={form.title}/>}
  </div>
}
