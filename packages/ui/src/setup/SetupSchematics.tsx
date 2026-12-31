import { Check } from '../symbols'

export type Drawing = 'light' | 'webnovel' | 'scholar' | 'blank' | 'simple' | 'memo' | 'manual' | 'oncall' | 'guard'

const tone = 'var(--m3-c-top)', face = 'var(--m3-c)', ink = 'var(--m3-on-surface)'
const pen = 'var(--m3-primary)', tick = 'var(--v5-ok)', sheet = 'var(--m3-p-cont)'
const box = (x: number, y: number, width: number, height: number, fill = face, stroke = tone, rx = 7) =>
  <rect x={x} y={y} width={width} height={height} rx={rx} fill={fill} stroke={stroke} strokeWidth="1.6"/>
const line = (x: number, y: number, w: number, c = tone, h = 4) =>
  <rect x={x} y={y} width={w} height={h} rx={h / 2} fill={c}/>
const dot = (cx: number, cy: number, r: number, c = pen) => <circle cx={cx} cy={cy} r={r} fill={c}/>

function motif(kind: Drawing) {
  switch (kind) {
    case 'light': return <>
      {box(32,12,88,50,face,'var(--v5-edge)',10)}
      {line(45,24,37,pen,5)}{line(45,35,53)}{line(45,45,44)}
      <path d="M98 12h10v18l-5-3-5 3z" fill={pen} opacity=".75"/>
    </>
    case 'webnovel': return <>
      {box(17,14,24,46)}{line(22,22,14,pen,3)}{line(22,30,10,tone,3)}{line(22,38,12,tone,3)}
      {box(46,14,49,46)}{line(55,24,31)}{line(55,34,26)}{line(55,44,19)}
      {box(100,14,33,21,sheet,pen)}{dot(109,24,3)}{line(115,23,11,pen,3)}
      {box(100,40,33,20)}
    </>
    case 'scholar': return <>
      {box(22,14,45,46)}{line(31,25,26)}{line(31,36,18,pen)}{line(31,46,24)}
      <path d="M71 32h10l-3-3m3 13H71l3 3" fill="none" stroke={pen} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/>
      {box(85,14,45,46)}{box(94,40,6,12,tone,'none',2)}{box(104,31,6,21,'var(--m3-on-surface-2)','none',2)}
      {box(114,23,6,29,pen,'none',2)}
    </>
    case 'blank': return <>
      {box(39,13,74,48,face,'var(--v5-edge)',9)}
      {line(53,29,43)}{line(53,40,21)}
      {line(80,38,2,pen,9)}
    </>
    case 'simple': return <>
      <g transform="rotate(-9 76 38)">{box(38,15,60,43,face,tone)}</g>
      {box(52,19,62,41,sheet,pen)}{dot(68,35,6)}
      <path d="M58 52q10-16 20 0" fill={pen} opacity=".6"/>
      {line(81,30,23,ink)}{line(81,40,16,pen,3)}
    </>
    case 'memo': return <>
      <path d="M40 46 68 25 95 45 116 30M40 46h55" stroke={pen} strokeDasharray="4 4" fill="none" opacity=".65" strokeWidth="1.6"/>
      {dot(40,46,9,tone)}{dot(68,25,7)}{dot(95,45,10,sheet)}{box(88,38,14,14,'none',pen,7)}
      {dot(116,30,5,'var(--m3-on-surface-2)')}
    </>
    case 'manual': return <>
      {line(28,33,96,tone,10)}{dot(53,38,6)}
    </>
    case 'oncall': return <>
      {line(15,24,120,tone,9)}{dot(70,28.5,5,ink)}
      {box(15,42,73,9,sheet,pen,5)}{line(94,42,41,tone,9)}{dot(112,46.5,6)}
    </>
    case 'guard': return <>
      {line(17,33,94,tone,8)}{dot(42,37,4,tick)}{dot(72,37,4,tick)}
      <path d="m114 21 14 5v10q0 12-14 18-14-6-14-18V26z" stroke={tick} fill="var(--v5-ok-bg)" strokeWidth="1.8"/>
      <path d="m107 36 5 5 9-10" stroke={tick} fill="none" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
    </>
  }
}

export type Choice<K extends Drawing> = { key: K; title: string; body: string; note: string }
export function Cards<K extends Drawing>({ items, value, select, label }: {
  items: Choice<K>[]; value: K; select(key: K): void; label: string
}) {
  return <div role="group" aria-label={label} className="v5-cards">
    {items.map(item => <button type="button" className="v5-card" data-choice={item.key} aria-pressed={item.key === value}
      onClick={() => select(item.key)} key={item.key}>
      <span className="schematic-well" aria-hidden="true">
        <svg width="152" height="74" viewBox="0 0 152 74">{motif(item.key)}</svg>
        <span className="v5-radio">{item.key === value && <Check/>}</span>
      </span>
      <span className="v5-card-text"><strong>{item.title}</strong><span>{item.body}</span><small>{item.note}</small></span>
    </button>)}
  </div>
}

export function Folder({ file = false }: { file?: boolean }) {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.5" fill="none"
    strokeLinecap="round" strokeLinejoin="round">
    {file ? <path d="M5 2h6l5 5v11H5zM11 2v5h5M8 11h5M8 14h4"/> : <path d="M2 5a1 1 0 0 1 1-1h5l2 2h7a1 1 0 0 1 1 1v9H2z"/>}
  </svg>
}
