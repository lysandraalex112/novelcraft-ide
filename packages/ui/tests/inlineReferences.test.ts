import { expect, test } from 'bun:test'
import { IncrementalCitationScanner, type Diagnostic, type Entry } from '../../core/src/browser'
import { buildLineRefDecorations } from '../src/InlineReferences'

const entries: Entry[] = [
  {
    id: 'src-01',
    name: '核心原典',
    kind: '原典',
    category: 'source',
    summary: '核心概念原典条目',
    detail: '核心概念原典详细说明。',
    origin: 'sources/src-01.md',
    explicit: true,
    variants: [
      { id: 'v1', label: 'A版', text: '甲' },
      { id: 'v2', label: 'B版', text: '乙' },
    ],
  },
  {
    id: 'linfeng',
    name: '林风',
    kind: '人物',
    category: 'character',
    summary: '主角',
    detail: '主角说明。',
    origin: 'characters/linfeng.md',
    explicit: false,
  },
]

const sampleLine = '核心概念辨析可参见 [@src-01] 与实盘指标 [[核心原典]]，林风点头，断链 [@missing]。'

function decoAttrs(deco: ReturnType<typeof buildLineRefDecorations>[number]): Record<string, string> {
  const type = (deco as unknown as { type?: { attrs?: Record<string, string> } }).type
  return type?.attrs ?? {}
}

function decoKey(deco: ReturnType<typeof buildLineRefDecorations>[number]): string | undefined {
  const spec = (deco as unknown as { spec?: { key?: string } }).spec
  return spec?.key
}

function isWidget(deco: ReturnType<typeof buildLineRefDecorations>[number]): boolean {
  const type = (deco as unknown as { type?: { toDOM?: unknown } }).type
  return typeof type?.toDOM === 'function'
}

const sampleDiags: Diagnostic[] = [
  {
    id: 'diag-1',
    line: 0,
    start: 0,
    end: 4,
    kind: 'drift',
    severity: 'warning',
    title: '数值漂移',
    message: '测试诊断',
    excerpt: '核心概念',
  },
]

test('沉浸模式折叠显式引用与双链，且不显示隐式词条、断链红波浪、角标或内联诊断', () => {
  const scanner = new IncrementalCitationScanner()
  const res = scanner.update([sampleLine], entries)
  const decos = buildLineRefDecorations({
    hits: res.hitsByLine[0] ?? [],
    signMap: res.signsByLine[0] ?? new Map(),
    offset: 0,
    collapsedCaret: null,
    innerEditRange: null,
    reviewing: false,
    pendingRanges: [],
    entries,
    markMode: 'immerse',
    lineDiagnostics: sampleDiags,
  })

  const pandocStart = 1 + sampleLine.indexOf('[@src-01]')
  const pandocEnd = pandocStart + '[@src-01]'.length
  const wikiStart = 1 + sampleLine.indexOf('[[核心原典]]')
  const wikiEnd = wikiStart + '[[核心原典]]'.length
  const implicitStart = 1 + sampleLine.indexOf('林风')
  const implicitEnd = implicitStart + '林风'.length
  const brokenStart = 1 + sampleLine.indexOf('[@missing]')
  const brokenEnd = brokenStart + '[@missing]'.length

  // [@src-01] folded into (核心原典) widget
  expect(
    decos.some(
      (d) =>
        d.from === pandocStart &&
        d.to === pandocEnd &&
        decoAttrs(d).class === 'md-syntax-hide',
    ),
  ).toBe(true)
  expect(
    decos.some((d) => isWidget(d) && decoKey(d)?.startsWith('cite-') && decoKey(d)?.includes('(核心原典)')),
  ).toBe(true)

  // [[核心原典]] hides [[ and ]], inner text has no data-sign or ambiguous-ref
  expect(
    decos.some(
      (d) => d.from === wikiStart && d.to === wikiStart + 2 && decoAttrs(d).class === 'md-syntax-hide',
    ),
  ).toBe(true)
  expect(
    decos.some(
      (d) => d.from === wikiEnd - 2 && d.to === wikiEnd && decoAttrs(d).class === 'md-syntax-hide',
    ),
  ).toBe(true)
  const wikiInner = decos.find((d) => d.from === wikiStart + 2 && d.to === wikiEnd - 2)
  expect(wikiInner).toBeDefined()
  const wikiAttrs = decoAttrs(wikiInner!)
  expect(wikiAttrs['data-sign']).toBeUndefined()
  expect(wikiAttrs.class).not.toContain('ambiguous-ref')

  // Implicit entity 林风 has NO decoration
  expect(decos.some((d) => d.from === implicitStart && d.to === implicitEnd)).toBe(false)

  // Broken citation [@missing] has NO broken-cite inline decoration
  expect(
    decos.some(
      (d) =>
        d.from === brokenStart &&
        d.to === brokenEnd &&
        (decoAttrs(d).class ?? '').includes('broken-cite'),
    ),
  ).toBe(false)

  // Inline diagnostics are suppressed
  expect(decos.some((d) => (decoAttrs(d).class ?? '').includes('research-diag-'))).toBe(false)
})

test('沉浸模式下光标进入双链内部时展开该双链，其余引用保持折叠', () => {
  const scanner = new IncrementalCitationScanner()
  const res = scanner.update([sampleLine], entries)
  const wikiStart = 1 + sampleLine.indexOf('[[核心原典]]')
  const wikiEnd = wikiStart + '[[核心原典]]'.length
  const pandocStart = 1 + sampleLine.indexOf('[@src-01]')
  const pandocEnd = pandocStart + '[@src-01]'.length

  const decos = buildLineRefDecorations({
    hits: res.hitsByLine[0] ?? [],
    signMap: res.signsByLine[0] ?? new Map(),
    offset: 0,
    collapsedCaret: wikiStart + 3,
    innerEditRange: { from: wikiStart + 3, to: wikiStart + 3 },
    reviewing: false,
    pendingRanges: [],
    entries,
    markMode: 'immerse',
  })

  expect(
    decos.some(
      (d) =>
        d.from === wikiStart &&
        d.to === wikiEnd &&
        (decoAttrs(d).class ?? '').includes('md-token-editing'),
    ),
  ).toBe(true)
  expect(
    decos.some(
      (d) =>
        (d.from === wikiStart && d.to === wikiStart + 2 && decoAttrs(d).class === 'md-syntax-hide') ||
        (d.from === wikiEnd - 2 && d.to === wikiEnd && decoAttrs(d).class === 'md-syntax-hide'),
    ),
  ).toBe(false)
  expect(
    decos.some(
      (d) =>
        d.from === pandocStart &&
        d.to === pandocEnd &&
        decoAttrs(d).class === 'md-syntax-hide',
    ),
  ).toBe(true)
})

test('写作与考据模式保留隐式词条与断链标识，考据模式附加诊断与角标', () => {
  const scanner = new IncrementalCitationScanner()
  const res = scanner.update([sampleLine], entries)
  const implicitStart = 1 + sampleLine.indexOf('林风')
  const implicitEnd = implicitStart + '林风'.length
  const brokenStart = 1 + sampleLine.indexOf('[@missing]')
  const brokenEnd = brokenStart + '[@missing]'.length

  const writeDecos = buildLineRefDecorations({
    hits: res.hitsByLine[0] ?? [],
    signMap: res.signsByLine[0] ?? new Map(),
    offset: 0,
    collapsedCaret: null,
    innerEditRange: null,
    reviewing: false,
    pendingRanges: [],
    entries,
    markMode: 'write',
    lineDiagnostics: sampleDiags,
  })
  expect(writeDecos.some((d) => d.from === implicitStart && d.to === implicitEnd)).toBe(true)
  expect(
    writeDecos.some(
      (d) =>
        d.from === brokenStart &&
        d.to === brokenEnd &&
        (decoAttrs(d).class ?? '').includes('broken-cite'),
    ),
  ).toBe(true)
  expect(writeDecos.some((d) => (decoAttrs(d).class ?? '').includes('research-diag-'))).toBe(false)

  const researchDecos = buildLineRefDecorations({
    hits: res.hitsByLine[0] ?? [],
    signMap: res.signsByLine[0] ?? new Map(),
    offset: 0,
    collapsedCaret: null,
    innerEditRange: null,
    reviewing: false,
    pendingRanges: [],
    entries,
    markMode: 'research',
    lineDiagnostics: sampleDiags,
  })
  expect(researchDecos.some((d) => d.from === implicitStart && d.to === implicitEnd)).toBe(true)
  expect(
    researchDecos.some(
      (d) =>
        d.from === brokenStart &&
        d.to === brokenEnd &&
        (decoAttrs(d).class ?? '').includes('broken-cite'),
    ),
  ).toBe(true)
  expect(researchDecos.some((d) => (decoAttrs(d).class ?? '').includes('research-diag-warn'))).toBe(true)
  expect(researchDecos.some((d) => Boolean(decoAttrs(d)['data-sign']))).toBe(true)
})

test('合法的非词条 CommonMark 参考式链接在沉浸与写作模式均折叠定界符且不标断链', () => {
  const line = '实测带隙为 [1.42 eV][ext]。'
  const refLinks = { ext: 'https://example.com' }
  const scanner = new IncrementalCitationScanner()
  const res = scanner.update([line], entries, refLinks)
  const start = 1 + line.indexOf('[1.42 eV][ext]')
  const closeBracket = '[1.42 eV][ext]'.indexOf('][')
  const end = start + '[1.42 eV][ext]'.length

  for (const markMode of ['immerse', 'write'] as const) {
    const decos = buildLineRefDecorations({
      hits: res.hitsByLine[0] ?? [],
      signMap: res.signsByLine[0] ?? new Map(),
      offset: 0,
      collapsedCaret: null,
      innerEditRange: null,
      reviewing: false,
      pendingRanges: [],
      entries,
      markMode,
    })
    expect(
      decos.some(
        (d) => d.from === start && d.to === start + 1 && decoAttrs(d).class === 'md-syntax-hide',
      ),
    ).toBe(true)
    expect(
      decos.some(
        (d) =>
          d.from === start + closeBracket &&
          d.to === end &&
          decoAttrs(d).class === 'md-syntax-hide',
      ),
    ).toBe(true)
    expect(decos.some((d) => (decoAttrs(d).class ?? '').includes('broken-cite'))).toBe(false)
  }
})
