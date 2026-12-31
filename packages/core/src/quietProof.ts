import { privateSpans } from './authorPrivacy'
import { smartFormatChineseProse } from './codec'

export type QuietSuggestion = {
  line: number
  fromOffset: number
  toOffset: number
  selectionText: string
  replacement: string
}

// At most one changed prose paragraph. Compare the common suffix as well as
// the prefix, so inserting a paragraph never "discovers" untouched paragraphs.
export function quietSuggestion(before: readonly string[], after: readonly string[]): QuietSuggestion | undefined {
  let line = 0
  while (line < before.length && before[line] === after[line]) line++
  let end = after.length
  let oldEnd = before.length
  while (end > line && oldEnd > line && before[oldEnd - 1] === after[end - 1]) { end--; oldEnd-- }
  if (end !== line + 1 || oldEnd > line + 1 || privateSpans(after).has(line)) return
  const paragraph = after[line]
  if (!paragraph || paragraph.length > 2000 || /^(?: {4}|\t)/.test(paragraph) || /[\r\n]/.test(paragraph)) return
  const selectionText = paragraph.trim()
  // Be conservative with code, incomplete Markdown/TeX, data, citations and identifiers.
  if (!/\p{Script=Han}/u.test(selectionText) ||
      /[^\p{Script=Han} ，。？！、：；“”‘’（）…—·　.\-]/u.test(selectionText) ||
      !/(?:\.{3}|--)/.test(selectionText) || /-{3}|\.{7}/.test(selectionText)) return
  // A multi-paragraph comment or unfinished display can surround a plain-looking line.
  let comment = false
  let block = ''
  for (let i = 0; i < line; i++) {
    for (const s of after[i].split(/\r?\n/)) {
      if (comment || s.includes('<!--')) {
        if (s.includes('<!--') || s.includes('-->')) comment = s.lastIndexOf('<!--') > s.lastIndexOf('-->')
        continue
      }
      const t = s.trim()
      if (block) {
        if (t.endsWith(block)) block = ''
        continue
      }
      const open = /^(?:\x60{3,}|~{3,}|\$\$|\\\[)/.exec(t)?.[0]
      if (open) {
        const close = open === '\\[' ? '\\]' : open
        if (t.length === open.length || !t.endsWith(close)) block = close
      }
    }
  }
  if (block || comment) return
  const replacement = smartFormatChineseProse([selectionText])[0]
  if (replacement === selectionText) return
  const fromOffset = paragraph.indexOf(selectionText)
  return { line, fromOffset, toOffset: fromOffset + selectionText.length, selectionText, replacement }
}
