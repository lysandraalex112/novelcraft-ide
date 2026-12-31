import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { creatorPersona, type CreatorPersona } from '../../shared/authorPresets'
import { isSetupRequest, personaDefaults, type AuthorDefaults, type SetupRequest } from '../../shared/authorProfile'
import { resolveImportPlan } from '../../core/src/importPlan'
import type { SetupBridge } from './bridge/hostBridge'
import { importForm, ImportWorkbench } from './ImportWorkbench'
import { ArrowLeft, BookOpen } from './symbols'
import { Segments, Storage, Toggle, type SetupTools } from './setup/SetupControls'
import { Folder } from './setup/SetupSchematics'
import { ColorStrip, PaperPreview, PaperStep, type Scratch } from './setup/SetupPreview'
import { AssistantStep, PersonaStep, PreferenceStep, preferenceHeading } from './setup/SetupPreferences'
import { toneStyle } from './setup/palette'

const steps = ['欢迎', '写什么', '稿纸', '设定', '助手', '书柜']
const importing = 6

function Welcome({ tools, start, existing, scratch }: {
  tools: SetupTools; start(): void; existing(): void; scratch: Scratch
}) {
  return <div className="v5-welcome">
    <div className="v5-welcome-text">
      <span className="v5-tag"><span aria-hidden>✦</span> 墨枢 NovelCraft · 中文写作空间</span>
      <h1>欢迎使用墨枢</h1>
      <p>选一张喜欢的稿纸，安静地写下第一行。<br/>已有故事，也可以把正文、人物和大纲一起带来。</p>
      <div className="v5-row">
        <button className="v5-primary" onClick={start}>开始配置 <span aria-hidden>→</span></button>
        <button className="v5-outline" onClick={existing}><Folder/>导入已有小说…</button>
      </div>
      <button className="v5-open-book" data-browse="openBook"
        onClick={() => tools.send({ type: 'browsePath', target: 'openBook', scholar: tools.value.persona === 'scholar' })}>
        <Folder/>打开已有书稿文件夹…
      </button>
    </div>
    <div className="v5-hero-art">
      <PaperPreview hero tools={tools} scratch={scratch}/>
      <div className="v5-float v5-hero-swatches"><ColorStrip short tools={tools}/><small>试试纸色</small></div>
      <div className="v5-float v5-hero-card">
        <div className="v5-spread"><strong>角色小卡 · 夏织</strong><kbd>F12</kbd></div>
        <small>怕冷，偏爱雨天。口头禅　「才没有呢！」</small>
      </div>
    </div>
  </div>
}

function StartBook({ tools, title, setTitle, existing, include, setInclude }: {
  tools: SetupTools; title: string; setTitle(title: string): void; existing(): void; include: boolean; setInclude(on: boolean): void
}) {
  const { value, change, state } = tools
  return <div className="v5-stack">
    <Storage tools={tools} title={title}/>
    <div className="v5-pair v5-start-book">
      <section className="v5-block">
        <div className="v5-spread"><strong>{state.hasBook || state.saved ? '新建作品' : '新建第一部作品'}</strong>
          <small>留空进入书架</small></div>
        <input value={title} aria-label="新书名" placeholder="书名，例如《雨停后再出发》" maxLength={100}
          onChange={e => setTitle(e.target.value)}/>
        {state.tavernSelection && <small>已选 {state.tavernSelection.count} 张酒馆卡，填写书名后随新书写入。</small>}
        {Object.values(value.brief).some(t => t.trim()) &&
          <Toggle label="将选填偏好写入新书" checked={include} set={setInclude}/>}
        <Toggle label="打开第一章时，提示常用入口" checked={value.showFirstChapterTips}
          set={showFirstChapterTips => change({ showFirstChapterTips })}/>
      </section>
      <button className="v5-block v5-book-import" onClick={existing}>
        <strong>{state.importResult ? '继续核对已有小说' : '导入手头已有的小说'} <span aria-hidden>→</span></strong>
        <span>只有正文也能开始。已有设定与大纲，可一起整理到新书里。</span>
        <small>原文件留在原处</small>
      </button>
    </div>
  </div>
}

export function AuthorSetup({ bridge, notice }: { bridge: SetupBridge; notice?: string }) {
  const { state } = bridge
  const [value, setValue] = useState<AuthorDefaults>(() => ({
    ...state.profile.defaults, ideTheme: '',
    enableBookChecks: state.hasBook ? state.localCheck : state.profile.defaults.enableBookChecks,
  }))
  const saved = state.saved && state.profile.defaults.onboardingCompleted
  const [step, setStep] = useState(() => state.openImport ? importing : 0)
  const [reviewed, setReviewed] = useState(saved)
  const [intent, setIntent] = useState(Boolean(state.openImport))
  const [title, setTitle] = useState('')
  const [include, setInclude] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showNotice, setShowNotice] = useState(true)
  const area = useRef<HTMLDivElement>(null)
  const scratch = useRef<Partial<Record<CreatorPersona,string>>>({})
  const lastRoute = useRef(state.openImport)
  const preview = state.importResult?.preview
  const [working, setWorking] = useState(() => importForm(preview))
  const form = working.id === (preview?.id ?? '') && working.sourceId === (preview?.sourceId ?? '') ? working : importForm(preview, working)
  useLayoutEffect(() => {
    if (form !== working) setWorking(form)
  }, [form, working])
  const scholar = value.persona === 'scholar' || value.creativeMode === 'hybrid'
  const active = state.ideThemes?.find(t => t.id === (value.ideTheme || state.activeIdeTheme))
  const needSteps = !reviewed && !saved
  const paths = state.profile.paths
  const heading = [
    [], ['你平时主要写什么？','先选最常写的一种。后面会按你的习惯准备，随时可以再改。'],
    ['挑一张久看不累的稿纸','点选纸色，试写几句。打开「•••」可选择宿主主题或单独锁定纸色。'],
    preferenceHeading[value.persona], ['写稿时，希望助手怎么配合你？','无论怎样选，写进正文的每一处改动都由你决定。'],
    ['书柜放哪块盘？接下来怎么开篇？','选好书柜，就可以新建作品，或把已有小说整理成一份新书稿。'],
  ][step]
  function clear() { setError(''); setShowNotice(false) }
  function go(next: number) {
    clear()
    setStep(next)
    if (next === 5) setReviewed(true)
  }
  function send(request: SetupRequest) {
    if (busy) return
    if (!isSetupRequest(request)) { setError('请检查书名与偏好。密钥只能填在宿主的密码框。'); return }
    clear()
    setBusy(true)
    bridge.send(request)
  }
  function change(next: Partial<AuthorDefaults>) {
    clear()
    setValue(v => ({ ...v, ...next }))
    if (next.channel === 'offline' || next.ticketPolicy === 'localOnly') {
      setWorking({ ...form, choices: { ...form.choices, bgExtractWorld: false, bgAuditLoreDrift: false } })
    }
  }
  const tools: SetupTools = { state, value, change, print: patch => change({ paper: { ...value.paper, ...patch } }), send }
  function choosePersona(persona: CreatorPersona) {
    if (value.persona === persona) return
    const d = personaDefaults(persona)
    const { size, line, font, theme, autoPunctuation, paragraphGap, indent } = value.paper
    change({
      persona, layout: d.layout, foldPanels: d.foldPanels, paper: { ...d.paper, size, line, font, theme, autoPunctuation, paragraphGap, indent },
      creativeMode: d.creativeMode, template: d.template, genres: d.genres, proseStyles: d.proseStyles,
      silentChecks: d.silentChecks, disciplines: d.disciplines,
    })
  }

  useEffect(() => {
    setBusy(false)
    setShowNotice(true)
    if (state.openImport && lastRoute.current !== state.openImport) {
      lastRoute.current = state.openImport
      setIntent(true)
      go(importing)
    }
  }, [bridge])
  useLayoutEffect(() => {
    area.current?.scrollTo(0, 0)
    if (step) area.current?.focus({ preventScroll: true })
  }, [step])
  function enterImport() {
    setIntent(true)
    go(importing)
    if (state.mock && !preview) send({ type: 'mockImport', scene: 'A' })
    else if (preview && scholar !== state.importResult?.scholar) send({ type: 'importInspect', scholar })
  }
  function checkShelf() {
    if (paths.shelf) return true
    setError('请先为书柜选一个位置。')
    const storage = area.current?.querySelector<HTMLElement>('.v5-storage')
    storage?.focus()
    storage?.scrollIntoView({ block: 'nearest' })
    return false
  }
  function finish(action: 'save' | 'create' | 'import') {
    if (state.readOnly) { setError(state.readOnly); return }
    if (action === 'import' && needSteps) { go(1); return }
    if (!checkShelf()) return
    const defaults = { ...value, onboardingCompleted: true }
    const revision = state.profile.revision
    if (action === 'import') {
      if (!preview) { setError('请先选择小说文件夹或文稿。'); return }
      if (scholar !== state.importResult?.scholar) { send({ type: 'importInspect', scholar }); return }
      if (!resolveImportPlan(preview, form.choices.overrides).habits.chapters) { setError('请至少保留一份正文。'); return }
      if (!form.title.trim()) { setError('请给迁入的作品取一个书名。'); return }
      send({ type: 'importConfirm', revision, defaults, previewId: preview.id, choices: form.choices, title: form.title.trim() })
    } else if (action === 'create' && title.trim()) {
      send({ type: 'setupCreateBook', revision, defaults, title: title.trim(), includeBrief: include, tavernId: state.tavernSelection?.id ?? '' })
    } else {
      if (action === 'create' && state.tavernSelection) { setError('请填写新书名，或回到设定页移除已选的酒馆卡。'); return }
      send({ type: 'setupSave', revision, defaults, bookshelf: action === 'create' })
    }
  }
  function back() {
    if (step === importing) {
      setIntent(false)
      go(needSteps ? 0 : 5)
    } else go(Math.max(0, step - 1))
  }
  const next = () => step === importing ? finish('import') : step < 5 ? go(step + 1) :
    intent && !title.trim() ? enterImport() : finish('create')
  const noticeText = error || state.readOnly || (showNotice ? notice : '')
  const inImport = step === importing
  const scene = preview && resolveImportPlan(preview, form.choices.overrides).full ? 'B' : 'A'
  const cta = inImport ? needSteps ? '继续设置' : '开始导入并打开书稿'
    : step < 5 ? '下一步' : title.trim() ? '完成并创建新书' : intent ? '继续核对旧稿' : '完成并进入书架'
  return <div className="author-setup-backdrop" style={toneStyle(value.palette, active)} data-palette={value.palette}
    data-contrast={value.palette === 'host' && active?.kind === 'hc' ? 'high' : undefined}
    onKeyDown={e => {
      // 宿主在 window 接收快捷键。浏览器预览才需要隔离底下的写作区。
      if (!bridge.native) e.stopPropagation()
      if (e.key === 'Escape' && !busy && !e.nativeEvent.isComposing && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey
        && !(e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable]'))) {
        e.stopPropagation()
        e.preventDefault()
        if (step) back()
        else send({ type: 'setupSkip' })
      }
    }}>
    <main className="author-setup-modal" role="dialog" aria-modal="true" aria-label={inImport ? '已有作品智能导入与建卡准备' : '写作设置与引导'}
      aria-busy={busy} data-step={inImport ? 'import' : step} data-persona={value.persona}>
      <header className="v5-header">
        {inImport ? <div className="v5-row">
          <button onClick={back}><ArrowLeft/>返回</button><strong>已有作品智能导入与建卡准备</strong>
        </div> : <div className="v5-brand"><BookOpen/><strong>墨枢</strong>
          {step > 0 && <small>{creatorPersona[value.persona].label} · {steps[step]}</small>}
        </div>}
        {inImport ? state.mock && <Segments label="模拟导入场景" value={scene}
          choices={[['A','场景 A · 仅正文'],['B','场景 B · 正文、设定与大纲']]}
          select={scene => send({ type: 'mockImport', scene })}/> : step === 0
          ? <div className="v5-row">
            {saved && <button onClick={() => go(2)}>修改偏好</button>}
            <button onClick={() => send({ type: 'setupSkip' })}>{saved ? '关闭' : '稍后设置'}</button>
          </div> : <div className="v5-row">
            {saved && <button onClick={() => send({ type: 'setupSkip' })}>取消</button>}
            {saved && <select value={step} aria-label="切换设置页" onChange={e => go(Number(e.target.value))}>
              {steps.slice(1).map((label, i) => <option key={label} value={i + 1}>{label}</option>)}
            </select>}
            <div role="progressbar" aria-label="设置进度" aria-valuenow={step} aria-valuemin={1} aria-valuemax={5} className="v5-progress">
              {steps.slice(1).map((label, i) => <i key={label} className={i + 1 === step ? 'active' : i < step ? 'past' : ''}/>)}
            </div>
          </div>}
      </header>
      <div ref={area} tabIndex={-1} className="setup-scroll">
        <div className="v5-center" key={step}>
          {heading?.length > 0 && <div className={'v5-intro' + ([2,5].includes(step) || (step === 3 && value.persona !== 'light') ? ' left' : '')}>
            <h1>{heading[0]}</h1><p>{heading[1]}</p>
          </div>}
          {step === 0 && <Welcome tools={tools} start={() => go(1)} existing={enterImport} scratch={scratch}/>}
          {step === 1 && <PersonaStep tools={tools} choose={choosePersona}/>}
          {step === 2 && <PaperStep tools={tools} scratch={scratch}/>}
          {step === 3 && <PreferenceStep tools={tools}/>}
          {step === 4 && <AssistantStep tools={tools}/>}
          {step === 5 && <StartBook tools={tools} title={title} setTitle={s => { clear(); setTitle(s) }} existing={enterImport}
            include={include} setInclude={setInclude}/>}
          {inImport && <ImportWorkbench tools={tools} form={form} update={f => { clear(); setWorking(f) }} first={needSteps}
            configure={() => go(needSteps ? 1 : 4)}/>}
        </div>
      </div>
      <footer className="v5-footer">
        {step > 0 && !inImport && <button onClick={back}><ArrowLeft/>上一步</button>}
        <div className="v5-notice" role="status" aria-live="polite" data-error={!!error || !!state.readOnly}>
          {busy ? '正在处理…' : noticeText || (inImport ? needSteps ? '检查后继续五步设置，最后选择书柜。' : '原稿保持不变，迁入新书。' : '')}
        </div>
        {step > 0 && <div className="v5-row">
          {inImport ? <button onClick={back}>稍后再导</button> :
            (saved || step === 5 && state.hasBook) && <button onClick={() => finish('save')}>仅保存设置</button>}
          <button className="v5-primary setup-primary" onClick={next}>{cta} <span aria-hidden>→</span></button>
        </div>}
      </footer>
    </main>
  </div>
}
