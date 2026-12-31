import type { KeyboardEvent, MouseEvent } from 'react'

// A second click can land on a different action when the list is replaced by its review.
export function guardButtonClick(e: MouseEvent<HTMLElement>) {
  if (e.detail <= 1 || !(e.target instanceof Element)) return
  if (!e.target.closest('button') && e.target !== e.currentTarget) return
  e.preventDefault()
  e.stopPropagation()
}

// Keep IME confirmation in text fields native. On a button, stopping propagation
// alone would leave Chromium free to synthesize a click from Enter.
export function guardButtonKey(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'Enter' && e.key !== ' ') return
  if (!e.repeat && !e.nativeEvent.isComposing && e.keyCode !== 229) return
  if (!(e.target instanceof Element) || !e.target.closest('button')) return
  e.preventDefault()
  e.stopPropagation()
}
