export type SearchRequest = {
  lines: string[]
  query: string
  exact: boolean
  whole: boolean
  regex: boolean
}
export type Hit = { line: number; start: number; from: string }
export type FindPosition = number | Pick<Hit, 'line' | 'start'>

// 替换后按新文本的末尾定位，不能沿用旧序号，也不能自动绕回刚替换的内容。
export function currentHitIndex(hits: Hit[], position: FindPosition): number {
  if (typeof position === 'number') return position < hits.length ? position : 0
  return hits.findIndex(h => h.line > position.line ||
    (h.line === position.line && h.start >= position.start))
}
export type SearchResult = { hits: Hit[]; error?: string }

// Keep offsets in UTF-16, as used by ProseMirror. Unclosed spans are
// protected through the end of the chapter, including across paragraphs.
function protectedRanges(lines: string[]) {
  const ranges: [number, number][] = []
  const text = lines.join('\n')
  const token = /<!--|\\begin\{[a-zA-Z]+\*?\}|\$\$|\\\[|\\\(|^[ \t]*(?:~{3,}|\x60{3,})|\x60+|\$|\[\[|\[|<[^>\n]+>/gm
  for (let m; (m = token.exec(text)); ) {
    const opening = m[0].trim()
    const start = m.index
    if (opening === '[') {
      function consumeBalanced(left: string, right: string) {
        let depth = 1
        while (depth && token.lastIndex < text.length) {
          const c = text[token.lastIndex++]
          if (c === '\\' && token.lastIndex < text.length) token.lastIndex++
          else if (c === left) depth++
          else if (c === right) depth--
        }
      }
      consumeBalanced('[', ']')
      if (text[token.lastIndex] === '(') {
        token.lastIndex++
        consumeBalanced('(', ')')
      } else if (text[token.lastIndex] === ':') {
        const newline = text.indexOf('\n', token.lastIndex)
        token.lastIndex = newline < 0 ? text.length : newline
      }
    } else if (!opening.endsWith('>')) {
      const close = opening.startsWith('\\begin') ? opening.replace('\\begin', '\\end') :
        opening === '<!--' ? '-->' : opening === '\\[' ? '\\]' :
        opening === '\\(' ? '\\)' : opening === '[[' ? ']]' : opening
      const end = text.indexOf(close, token.lastIndex)
      token.lastIndex = end < 0 ? text.length : end + close.length
    }
    ranges.push([start, token.lastIndex])
  }
  return ranges
}

export function findProse({ lines, query, exact, whole, regex }: SearchRequest): SearchResult {
  if (!query) return { hits: [] }
  let pattern: RegExp
  try {
    pattern = new RegExp(regex ? query : query.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), exact ? 'gu' : 'giu')
  } catch {
    return { hits: [], error: '正则表达式有误' }
  }
  const ranges = protectedRanges(lines)
  const words = whole ? new Intl.Segmenter('zh-CN', { granularity: 'word' }) : null
  const hits: Hit[] = []
  let base = 0, index = 0
  for (const [line, text] of lines.entries()) {
    const boundaries = new Set([text.length])
    if (words) for (const part of words.segment(text)) boundaries.add(part.index)
    for (const match of text.matchAll(pattern)) {
      const start = match.index!
      const from = match[0]
      if (!from || /[\r\n]/.test(from)) continue
      while (index < ranges.length && ranges[index][1] <= base + start) index++
      if (index < ranges.length && ranges[index][0] < base + start + from.length) continue
      if (whole && (!boundaries.has(start) || !boundaries.has(start + from.length))) continue
      if (hits.length >= 10000) return { hits: [], error: '匹配过多，请缩小范围' }
      hits.push({ line, start, from })
    }
    base += text.length + 1
  }
  return { hits }
}
