import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Preferences } from './bridge/hostBridge'

export function SplitPane({ children, panel, prefs, configure }: {
  children: ReactNode
  panel: (right: boolean, toggle?: () => void) => ReactNode
  prefs: Preferences
  configure(prefs: Preferences): void
}) {
  const root = useRef<HTMLDivElement>(null)
  const [bounds, setBounds] = useState({ width: 0, height: 0 })
  const [drag, setDrag] = useState<number>()
  useLayoutEffect(() => {
    const el = root.current!
    const measure = () => setBounds({ width: el.clientWidth, height: el.clientHeight })
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [])
  const wide = bounds.width >= 840
  const right = wide && prefs.trayDock === 'right'
  const tray = panel(right, wide ? () => configure({ ...prefs, trayDock: right ? 'bottom' : 'right' }) : undefined)
  const max = right ? bounds.width - 464 : Math.floor(bounds.height * 0.62)
  const min = Math.min(max, right ? 344 : 158)
  const clamp = (n: number) => Math.round(Math.max(min, Math.min(max, n)))
  const defaultHeight = Math.min(380, Math.max(350, bounds.height * 0.4))
  const size = clamp(drag ?? (right ? prefs.trayWidth ?? 390 : prefs.trayHeight ?? defaultHeight))
  function save(n: number) {
    configure({ ...prefs, [right ? 'trayWidth' : 'trayHeight']: clamp(n) })
    setDrag(undefined)
  }
  function measure(x: number, y: number) {
    const rect = root.current!.getBoundingClientRect()
    return clamp(right ? rect.right - x : rect.bottom - y)
  }
  return <div ref={root} className={'desktop-split' + (tray && right ? ' dock-right' : '')}>
    {children}
    {tray && <>
      <div role="separator" tabIndex={0} className="split-handle" aria-label="调整辅助面板大小"
        aria-orientation={right ? 'vertical' : 'horizontal'} aria-valuenow={size} aria-valuemin={min} aria-valuemax={max}
        onKeyDown={e => {
          const keys = right ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
          if (e.altKey || !keys.includes(e.key)) return
          e.preventDefault()
          save(size + (keys[0] === e.key ? 16 : -16))
        }}
        onPointerDown={e => { if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId) }}
        onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setDrag(measure(e.clientX, e.clientY)) }}
        onPointerUp={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) save(measure(e.clientX, e.clientY)) }}
        onLostPointerCapture={() => setDrag(undefined)}
      />
      <div className="dock" style={{ flexBasis: size }}>{tray}</div>
    </>}
  </div>
}
