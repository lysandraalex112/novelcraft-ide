import { useLayoutEffect, useRef, useState, type CSSProperties, type MutableRefObject } from 'react'
import { layoutMeta, markModeNames, paperNames, paragraphGapNames,
  type CreatorPersona, type FontKind, type PaperTheme } from '../../../shared/authorPresets'
import { newAuthorDefaults, type IdeThemeOption } from '../../../shared/authorProfile'
import { Check, ChevronDown, PenLine } from '../symbols'
import { Group, Segments, Toggle, type SetupTools } from './SetupControls'
import { paletteColors, swatches, swatchStyle } from './palette'

const fonts: [FontKind, string][] = [['song','宋体'],['kai','文楷'],['sans','黑体'],['mono','等宽']]
const chapters = {
  light: ['第一章　雨停后再出发', '前辈，把伞借我一下又不会少块肉！', '雨顺着透明伞骨滑落在石阶上。夏织把刚买的热菠萝包藏进怀里，悄悄踮起了脚。'],
  webnovel: ['第一章　潮生', '渡口等我，天亮之前别回头。', '沈砚按住腰间的旧剑。江上万盏河灯逆流而行，灯芯里映着同一座远山。'],
  scholar: ['第一节　水利与地势', '先辨水源，再校河道。', '对读沈括笔下的水利记载，须分清实测与转述。两本所记里程不同，先把异文列在一处。'],
} as const
const sample = (kind: CreatorPersona, corner: boolean) => {
  const [, line, para] = chapters[kind]
  return (corner ? '「' + line + '」' : '“' + line + '”') + '\n\n' + para
}

export type Scratch = MutableRefObject<Partial<Record<CreatorPersona, string>>>
export function PaperPreview({ tools, scratch, hero = false }: { tools: SetupTools; scratch: Scratch; hero?: boolean }) {
  const { value, state } = tools
  const { paper, persona, palette } = value
  const kind = hero ? 'light' : persona
  const current = state.ideThemes?.find(t => t.id === (value.ideTheme || state.activeIdeTheme))
  const name = paper.theme === 'host' ? palette : paper.theme
  const tones = paletteColors(name, current)
  const ref = useRef<HTMLDivElement>(null)
  const content = sample(kind, paper.quoteStyle === 'corner')
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || hero) return
    const text = scratch.current[kind]
    if (text !== undefined) {
      if (el.innerText !== text) el.innerText = text
      return
    }
    el.replaceChildren(...content.split('\n\n').map(line => {
      const p = document.createElement('div')
      p.textContent = line
      return p
    }))
  }, [kind, hero, content, scratch])
  return <div className="v5-paper" data-font={paper.font}
    style={{ backgroundColor: tones[11], color: tones[6], borderColor: tones[5] }}>
    <div className="v5-paper-head" style={{ color: tones[7], borderColor: tones[5] }}>
      <span>{chapters[kind][0]}</span><span>{hero ? '2,480 字 · 已保存' : '在这里试写 · 不会保存'}</span>
    </div>
    {hero ? <div className="v5-sample" style={{ fontSize: paper.size, lineHeight: paper.line }}>
      {content.split('\n')[0]}<br/><span className="v5-para">雨顺着透明伞骨滑落在石阶上。<u style={{ textDecorationColor: tones[8] }}>夏织</u>把刚买的热菠萝包藏进怀里。<i style={{ background: tones[8] }}/></span>
    </div> :
      <div ref={ref} className="v5-try" contentEditable="plaintext-only" suppressContentEditableWarning
        data-kind={kind} aria-label="试写稿纸" role="textbox" aria-multiline spellCheck={false}
        style={{ fontSize: paper.size, lineHeight: paper.line, caretColor: tones[8], textIndent: paper.indent ? '2em' : 0,
          '--v5-para-gap': { compact: '.3em', normal: '.6em', airy: '1em' }[paper.paragraphGap] } as CSSProperties}
        onInput={e => { scratch.current[kind] = e.currentTarget.innerText }}/>}
  </div>
}

export function ColorStrip({ tools, short = false, expand }: { tools: SetupTools; short?: boolean; expand?(): void }) {
  const { value, change } = tools
  const choose = (name: PaperTheme) => {
    change({ palette: name, ideTheme: '', paper: { ...value.paper, theme: name }, syncPaperWithIde: false })
  }
  return <div className="v5-swatches" aria-label="纸面配色" role="group">
    {(short ? swatches.filter(k => k !== 'solarized' && k !== 'sakura') : swatches).map(k =>
      <button key={k} type="button" aria-label={paperNames[k]} title={paperNames[k]} data-swatch={k}
        aria-pressed={value.palette === k} onClick={() => choose(k)}><i style={swatchStyle(k)}/></button>)}
    {expand && <button className="v5-more" aria-label="全部宿主主题与独立纸色" title="全部宿主主题与独立纸色" onClick={expand}>•••</button>}
  </div>
}

function NativeThemes({ tools }: { tools: SetupTools }) {
  const { state, value, change, print } = tools
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | IdeThemeOption['kind']>('all')
  const themes = (state.ideThemes ?? []).filter(t => (filter === 'all' || filter === t.kind) &&
    (t.label + ' ' + t.id).toLowerCase().includes(query.toLowerCase().trim()))
  const choose = (theme: IdeThemeOption) => {
    change({ ideTheme: theme.id, palette: 'host', paper: { ...value.paper, theme: value.syncPaperWithIde ? 'host' : value.paper.theme } })
  }
  return <div className="v5-more-options v5-theme-bank">
    <div className="v5-spread">
      <strong>已安装的宿主主题</strong>
      <Segments<typeof filter> compact value={filter} label="筛选宿主主题" select={setFilter}
        choices={[['all','全部'],['dark','深色'],['light','浅色'],['hc','高对比']]}/>
    </div>
    <input type="search" aria-label="查找主题" value={query} placeholder="按名称查找…" onChange={e => setQuery(e.target.value)}/>
    <div className="v5-theme-list" aria-label="已安装主题">
      {themes.map(t => <button key={t.id} title={t.id} data-host-theme={t.id} aria-pressed={t.id === (value.ideTheme || state.activeIdeTheme)}
        onClick={() => choose(t)}>
        <i style={swatchStyle('host', t)}/><span>{t.label}</span>{value.ideTheme === t.id && <Check/>}
      </button>)}
      {!themes.length && <small>没有匹配的主题。</small>}
    </div>
    <Toggle label="锁定纸色，切换宿主主题时保持不变" checked={!value.syncPaperWithIde}
      set={lock => change({ syncPaperWithIde: !lock, palette: lock ? value.palette : 'host',
        paper: { ...value.paper, theme: lock ? (value.paper.theme !== 'host' ? value.paper.theme : value.palette === 'host' ? 'antigravity' : value.palette) : 'host' } })}/>
    {!value.syncPaperWithIde && <Group label="独立纸色"><select aria-label="独立纸色" value={value.paper.theme}
      onChange={e => print({ theme: e.target.value as PaperTheme })}>
      {Object.entries(paperNames).filter(([k]) => k !== 'host').map(([k, name]) => <option key={k} value={k}>{name}</option>)}
    </select></Group>}
    <small>仅点选宿主主题会在完成时更改整个窗口的配色。{value.ideTheme && '已选 ' + value.ideTheme + '。'}</small>
  </div>
}

export function PaperStep({ tools, scratch }: { tools: SetupTools; scratch: Scratch }) {
  const [expanded, setExpanded] = useState(false)
  const { value, state, change, print } = tools
  const { paper, layout, persona } = value
  const theme = value.palette === 'host' ? value.ideTheme || state.activeIdeTheme || '跟随宿主' : paperNames[value.palette]
  return <div className="v5-paper-grid">
    <div className="v5-stack">
      <section className="v5-block">
        <div className="v5-spread"><strong>纸面配色</strong><small>{theme}</small></div>
        <ColorStrip tools={tools} expand={() => setExpanded(!expanded)}/>
        <small>上半是稿纸，左下是侧栏，右下是强调色。</small>
        {expanded && <NativeThemes tools={tools}/>}
      </section>
      <section className="v5-block">
        <div className="v5-spread">
          <strong>字体</strong><Segments label="正文字体" value={paper.font} choices={fonts} select={font => print({ font })}/>
        </div>
        <div className="v5-spread">
          <div className="v5-counter">
            <button aria-label="减小字号" onClick={() => print({ size: Math.max(14, paper.size - 1) })}>A<sup>−</sup></button>
            <output>{paper.size}px</output>
            <button aria-label="增大字号" onClick={() => print({ size: Math.min(26, paper.size + 1) })}>A<sup>+</sup></button>
          </div>
          <Segments label="引号样式" value={paper.quoteStyle} select={quoteStyle => print({ quoteStyle })}
            choices={[['corner','「」直角'],['curly','“ ” 弯引号']]}/>
        </div>
      </section>
      <details className="v5-detail">
        <summary><PenLine/>排版与窗口布局 <ChevronDown/></summary>
        <div className="v5-block">
          <Group label="行距"><input aria-label="行距" type="range" min="1.5" max="2.6" step="0.1" value={paper.line}
            onChange={e => print({ line: e.target.valueAsNumber })}/><output>{paper.line.toFixed(1)}</output></Group>
          <Group label="段距"><Segments label="段距" choices={Object.entries(paragraphGapNames)} value={paper.paragraphGap}
            select={paragraphGap => print({ paragraphGap: paragraphGap as keyof typeof paragraphGapNames })}/></Group>
          <Group label="版心"><Segments compact label="版心" value={paper.measure} choices={[['narrow','窄'],['standard','标准'],['wide','宽'],['fluid','随窗口']]}
            select={measure => print({ measure })}/></Group>
          <Group label="布局"><Segments compact label="工作台布局" value={layout}
            choices={[['focus','专注'],['desk','书桌'],['research',persona === 'light' ? '双栏' : '对读'],['ide','完整']]}
            select={next => {
              const preset = newAuthorDefaults(next)
              const { markMode, notes, numbers, trayDock, measure } = preset.paper
              change({ layout: next, foldPanels: preset.foldPanels, paper: { ...paper, markMode, notes, numbers, trayDock, measure } })
            }}/></Group>
          <small>{persona === 'light' ? '专注模式收起侧栏，按 Esc 找回顶栏。' : layoutMeta[layout].detail}</small>
          <Group label="标注"><Segments label="标注" value={paper.markMode}
            choices={[['immerse','沉浸'],['write','写作'],['research',persona === 'light' ? '高亮' : markModeNames.research]]}
            select={markMode => print({ markMode })}/></Group>
          <Group label="抽屉位置"><Segments label="抽屉位置" value={paper.trayDock} choices={[['bottom','底部'],['right','右侧']]}
            select={trayDock => print({ trayDock })}/></Group>
          {layout === 'focus' && <Toggle label="进入时收起侧栏" checked={value.foldPanels} set={foldPanels => change({ foldPanels })}/>}
          <Toggle label="保留底栏的书架入口" checked={value.showStatusEntry} set={showStatusEntry => change({ showStatusEntry })}/>
          <Toggle label="首行缩进" checked={paper.indent} set={indent => print({ indent })}/>
          <Toggle label="显示段号" checked={paper.numbers} set={numbers => print({ numbers })}/>
          <Toggle label="显示私注" checked={paper.notes} set={notes => print({ notes })}/>
          <Toggle label="中文标点辅助" checked={paper.autoPunctuation} set={autoPunctuation => print({ autoPunctuation })}/>
        </div>
      </details>
    </div>
    <PaperPreview tools={tools} scratch={scratch}/>
  </div>
}
