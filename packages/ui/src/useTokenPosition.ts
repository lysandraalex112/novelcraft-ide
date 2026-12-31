import { useLayoutEffect, useState, type RefObject } from 'react'
import type { Node as PmNode } from '@tiptap/pm/model'

type Bounds = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>

export type TokenAnchor = {
  doc: PmNode
  from: number
  to: number
  bounds(): Bounds
}

// The host can change the editor width or the paper height without closing
// an open card. Follow the actual token and measure the current palette.
export function useTokenPosition(ref: RefObject<HTMLDivElement | null>, target: TokenAnchor, gap: number) {
  const [pos, setPos] = useState({ left: 12, top: 12 })
  useLayoutEffect(() => {
    const card = ref.current
    if (!card) return
    function place() {
      if (!card?.isConnected) return
      const { width, height } = card.getBoundingClientRect()
      const rect = target.bounds()
      const pad = 12
      const above = rect.top - gap - pad
      const below = innerHeight - rect.bottom - gap - pad
      const x = (rect.left + rect.right - width) / 2
      const y = below >= height || below >= above ? rect.bottom + gap : rect.top - height - gap
      const left = Math.max(pad, Math.min(innerWidth - width - pad, Math.round(x)))
      const top = Math.max(pad, Math.min(innerHeight - height - pad, Math.round(y)))
      setPos(prev => prev.left === left && prev.top === top ? prev : { left, top })
    }
    place()
    const resize = new ResizeObserver(place)
    resize.observe(card)
    const scroller = document.querySelector('.scroller')
    if (scroller) resize.observe(scroller)
    window.addEventListener('resize', place)
    scroller?.addEventListener('scroll', place)
    return () => {
      resize.disconnect()
      window.removeEventListener('resize', place)
      scroller?.removeEventListener('scroll', place)
    }
  }, [ref, target, gap])
  return pos
}
