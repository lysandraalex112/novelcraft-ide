import { displayEquation } from '../../core/src/browser'

// Keep author-chosen delimiters, indentation and soft breaks on source edits.
export function editedFormula(original: string, tex: string, display: boolean): string {
  const wrappers = display
    ? [['$$', '$$'], ['\\[', '\\]']]
    : [['$', '$'], ['\\(', '\\)']]
  for (const [open, close] of wrappers) {
    if (!original.startsWith(open) || !original.endsWith(close)) continue
    if (open === '$' && original.startsWith('$$')) continue
    const inner = original.slice(open.length, -close.length)
    const start = inner.search(/\S/)
    if (start >= 0) return open + inner.slice(0, start) + tex + inner.slice(inner.trimEnd().length) + close
  }
  if (display && displayEquation(tex)) return tex
  return display ? `$$\n${tex}\n$$` : `$${tex}$`
}
