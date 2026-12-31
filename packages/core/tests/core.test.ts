import { describe, expect, test } from 'bun:test'
import {
  applyHunkDecisions,
  assembleContextPack,
  buildLogicChain,
  chapterFromText,
  computeProseDiff,
  computeWordStats,
  createEntryMatcher,
  detectReferenceTrigger,
  diffWords,
  entryFromText,
  lintChapter,
  patch,
  renderLatexToMathML,
  renameChapterHeader,
  splitSentences,
  withParagraphs,
} from '../src/browser'

describe('围栏感知无损 Codec 与 Frontmatter 保真', () => {
  test('保留 BOM、CRLF/LF、多空行、代码块内空行、公式块及 YAML 行内注释', () => {
    for (const eol of ['\n', '\r\n'] as const) {
      const header = [
        '\uFEFF---',
        'id: sec-01',
        'title: "先验演绎"  # 勿删注释',
        'order: 1',
        '---',
        '',
      ].join(eol)
      const codeFence = ['```python', 'encut = 520', '', 'bandgap = 1.38', '```'].join(eol)
      const mathFence = ['$$', 'E_g = E_{\\text{CBM}} - E_{\\text{VBM}}', '', '\\Delta E = -0.04\\,\\text{eV}', '$$'].join(eol)
      const body = [
        '',
        '第一段正文。  ',
        '',
        '',
        codeFence,
        '',
        mathFence,
        '',
        String.raw`*注* [B131] C:\手稿\康德`,
        '',
      ].join(eol)
      const full = header + body
      const ch = chapterFromText(full, '回退')
      expect(ch.paragraphs.length).toBe(4)
      expect(withParagraphs(ch, ch.paragraphs)).toBe(full)

      // 仅修改第一段一字，其余多空行与围栏块逐字节保持不变
      const edited = [...ch.paragraphs]
      edited[0] = '第一段修订。  '
      expect(withParagraphs(ch, edited)).toBe(full.replace('正文', '修订'))

      // 新插入一段，前后原有 2 空行间隔依然逐字节保留
      const inserted = [ch.paragraphs[0], '新增过渡段。', ...ch.paragraphs.slice(1)]
      const out = withParagraphs(ch, inserted)
      expect(out).toContain(`新增过渡段。${eol}${eol}${codeFence}`)
      expect(out.endsWith(`${String.raw`*注* [B131] C:\手稿\康德`}${eol}`)).toBe(true)
    }
  })

  test('最小化更新章节标题时不重排其他 YAML 键且不丢失注释', () => {
    const raw = '---\nid: ch-001\ntitle: "旧题" # 卷首\npov: 林风\n---\n正文'
    const ch = chapterFromText(raw, 'ch-001')
    const renamed = renameChapterHeader(ch, '断桥听雪', '雪夜试探')
    const text = withParagraphs(renamed, renamed.paragraphs)
    expect(text).toContain('title: "断桥听雪" # 卷首')
    expect(text).toContain('pov: 林风')
    expect(text).toContain('goal: "雪夜试探"')
  })

  test('patch 绝不切开 CRLF 或非 BMP 汉字代理对', () => {
    const a = '雪\r\n𠮷林风'
    const b = '雪\r\n🐉林风'
    const d = patch(a, b)!
    expect(a.slice(0, d.start) + d.text + a.slice(d.end)).toBe(b)
    expect(a.slice(d.start - 1, d.start + 1)).not.toBe('\r\n')
  })
})

describe('三段式中文与学术词级 LCS Diff', () => {
  test('句首和句尾同时改动时，完整保留中间未改动片段为 equal', () => {
    const from = '林风慢慢拔出青钢剑，目光冷冷落在阶前积雪上。'
    const to = '林风迅速拔出青钢剑，目光静静落在阶前青石上。'
    const res = diffWords(from, to)
    const equalTexts = res.tokens.filter((t) => t.kind === 'equal').map((t) => t.text).join('|')
    expect(equalTexts).toContain('拔出青钢剑，目光')
    expect(equalTexts).toContain('落在阶前')
  })

  test('智能分句保护闭合引号、英文缩写 KrV./Fig. 与实验小数 1.42 eV', () => {
    const para =
      '苏晴冷声道：“你敢！”在 Fig. 2 与 KrV. B131 的对照下，带隙在 1.42 eV 处收敛。第三句收尾。'
    const sents = splitSentences(para)
    expect(sents.map((s) => s.text)).toEqual([
      '苏晴冷声道：“你敢！”',
      '在 Fig. 2 与 KrV. B131 的对照下，带隙在 1.42 eV 处收敛。',
      '第三句收尾。',
    ])
  })

  test('跨段落相似度对齐与逐句选择性采纳/拒绝/微调回写', () => {
    const base = ['第一段不动。', '桥头风雪很急。林风双手平举青钢剑。', '第三段待删。']
    const target = ['第一段不动。', '桥头风雪很急。林风右手提剑横在阶前。', '新增第四段。']
    const diff = computeProseDiff('ch-001', base, target, {
      proposals: [{ from: '林风双手平举青钢剑', why: '左臂寒毒未清' }],
    })
    expect(diff.stats.unchangedParagraphs).toBe(1)
    const modBlock = diff.blocks.find((b) => b.kind === 'modified')!
    const replaceHunk = modBlock.hunks.find((h) => h.kind === 'replace')!
    expect(replaceHunk.reason).toBe('左臂寒毒未清')

    // 拒绝新增段，保留第2段新改写，恢复被删第3段
    const delHunk = diff.blocks.find((b) => b.kind === 'delete')!.hunks[0]
    const insHunk = diff.blocks.find((b) => b.kind === 'insert')!.hunks[0]
    const merged = applyHunkDecisions(diff, {
      [replaceHunk.id]: { status: 'accepted' },
      [delHunk.id]: { status: 'rejected' },
      [insHunk.id]: { status: 'rejected' },
    })
    expect(merged).toEqual(['第一段不动。', '桥头风雪很急。林风右手提剑横在阶前。', '第三段待删。'])
  })
})

describe('哲学多版本原典、防误伤词典、逻辑链与中文输入法 @ 触发', () => {
  const kantSource = entryFromText(
    [
      '---',
      'id: krv-apperception',
      'name: 先验统觉',
      'type: concept',
      'originalTerm: transzendentale Apperzeption',
      'aliases: [统觉的本源综合统一]',
      'dependsOn: [krv-intuition]',
      '---',
      '康德认识论最高原理。',
      '',
      '## A版 (1781) · KrV A107',
      '一切必然性皆以先验条件为根据，即先验统觉在想象力三重综合中的统一。',
      '',
      '## B版 (1787) · KrV B131',
      '“我思”必须能够伴随我的一切表象；否则就会有某种东西在我里面被表象，却完全不能被思维。',
    ].join('\n'),
    '先验统觉',
  )

  const intuition = entryFromText(
    '---\nid: krv-intuition\nname: 纯粹直观\ntype: concept\n---\n空间与时间作为感性纯形式。',
    '纯粹直观',
  )

  const shortAmbiguous = entryFromText(
    '---\nid: phase\nname: 相\ntype: concept\nexplicit: true\n---\n热力学均质体系。',
    '相',
  )

  const pbe = entryFromText(
    '---\nid: pbe\nname: PBE\ntype: concept\n---\nGGA 交换关联泛函。',
    'PBE',
  )

  test('无需手写 YAML 数组，普通 Markdown 二级标题自动拆解为多版本且可对比差异', () => {
    expect(kantSource.variants?.length).toBe(2)
    expect(kantSource.variants?.[0].label).toBe('A版 (1781)')
    expect(kantSource.variants?.[0].locus).toBe('KrV A107')
    expect(kantSource.variants?.[1].label).toBe('B版 (1787)')
    expect(kantSource.originalTerm).toBe('transzendentale Apperzeption')
  })

  test('explicit 短词不误伤日常汉字，英文缩写 PBE 不误伤 APBE2，显式引用精准识别', () => {
    const matcher = createEntryMatcher([kantSource, intuition, shortAmbiguous, pbe])
    const line =
      '两者相互呼应，在 APBE2 与 PBE 对比下，[[相]] 与先验统觉 [@krv-apperception#B版 (1787):B132] 构成论证核心。'
    const hits = matcher.scanLine(line)
    expect(hits.map((h) => ({ raw: h.raw, idx: h.index, explicit: h.explicit }))).toEqual([
      { raw: 'PBE', idx: 3, explicit: false },
      { raw: '[[相]]', idx: 2, explicit: true },
      { raw: '先验统觉', idx: 0, explicit: false },
      { raw: '[@krv-apperception#B版 (1787):B132]', idx: 0, explicit: true },
    ])
  })

  test('自动构建上游前提、全书引用段落与共现逻辑链', () => {
    const ch = chapterFromText(
      '---\nid: ch-02\ntitle: 范畴演绎\n---\n纯粹直观与先验统觉在此交汇 [@krv-apperception:B131]。',
      'ch-02',
    )
    const entries = [kantSource, intuition, shortAmbiguous, pbe]
    const chain = buildLogicChain(0, entries, [ch])
    expect(chain.upstream.some((u) => u.entryIndex === 1)).toBe(true)
    expect(chain.mentions.length).toBe(1)
    expect(chain.mentions[0].locator).toBe('B131')

    // 反向查看“纯粹直观”时，“先验统觉”自动出现在其下游推论链中
    const upstreamChain = buildLogicChain(1, entries, [ch])
    expect(upstreamChain.downstream.some((d) => d.entryIndex === 0)).toBe(true)
  })

  test('中文输入法友好的 @ 与 【【 引用补全触发器', () => {
    expect(detectReferenceTrigger('在康德看来@先验')).toEqual({
      fromOffset: 5,
      query: '先验',
      style: 'at',
    })
    expect(detectReferenceTrigger('联系 user@example.com')).toBeNull()
    expect(detectReferenceTrigger('参见【【纯粹')).toEqual({
      fromOffset: 2,
      query: '纯粹',
      style: 'wiki',
    })
  })
})

describe('实盘数据数值漂移、断链提示与上下文预算拼装', () => {
  const bandgapEntry = entryFromText(
    [
      '---',
      'id: eg-300k',
      'name: 钙钛矿带隙',
      'type: data',
      'dataFile: results/perovskite_300k.json',
      'dataKey: bandgap_ev',
      'unit: eV',
      'generatedBy: simulations/calc_dos.py',
      '---',
      '300 K 退火态 HSE06 带隙计算结果。',
    ].join('\n'),
    'eg-300k',
  )
  bandgapEntry.dataBindings![0].liveValue = 1.38

  test('检测正文数值相对实盘模拟结果的漂移并给出精确一键替换建议', () => {
    const ch = chapterFromText(
      [
        '---',
        'id: sec-03',
        'title: 电子结构分析',
        '---',
        '在 300 K 退火条件下，带隙收敛至 1.42 eV [@eg-300k]，同时存在断链 [@eg-300k_typo]。<!-- @note: 补一张能带图 -->',
      ].join('\n'),
      'sec-03',
    )
    const diags = lintChapter(ch, [bandgapEntry])
    const drift = diags.find((d) => d.kind === 'drift')!
    expect(drift).toBeDefined()
    expect(drift.excerpt).toBe('1.42 eV')
    expect(drift.replacement).toBe('1.38 eV')

    const broken = diags.find((d) => d.kind === 'broken-ref')!
    expect(broken).toBeDefined()
    expect(broken.message).toContain('eg-300k')

    const note = diags.find((d) => d.kind === 'note')!
    expect(note.message).toBe('补一张能带图')

    const stats = computeWordStats(ch.paragraphs)
    expect(stats.hanChars).toBeGreaterThan(15)
    expect(stats.platformChars).toBeGreaterThan(stats.hanChars)
  })

  test('按 Token 预算拼装包含上游依赖与实盘数值的防吃书上下文包', () => {
    const ch = chapterFromText('---\nid: sec-03\ntitle: 电子结构\n---\n此处引用 [@eg-300k]。', 'sec-03')
    const pack = assembleContextPack({
      chapter: ch,
      entries: [bandgapEntry],
      styleGuide: '保持学术严谨，物理量与单位之间留半角空格。',
      budgetTokens: 4000,
    })
    expect(pack.totalTokens).toBeLessThanOrEqual(4000)
    expect(pack.markdown).toContain('1.38 eV')
    expect(pack.markdown).toContain('保持学术严谨')
  })
})

describe('离线 LaTeX 到原生 MathML 渲染器', () => {
  test('正确渲染带上下标、分式、希腊字母、物理单位与求和的公式并防 XSS', () => {
    const eq = renderLatexToMathML(
      'E_g^{\\text{HSE06+SOC}} = E_{\\text{CBM}} - E_{\\text{VBM}} = 1.38\\,\\text{eV}',
      true,
    )
    expect(eq).toContain('<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">')
    expect(eq).toContain('<msubsup><mi>E</mi>')
    expect(eq).toContain('<mtext mathvariant="normal">HSE06+SOC</mtext>')
    expect(eq).toContain('<mn>1.38</mn>')
    expect(eq).toContain('<mtext mathvariant="normal">eV</mtext>')

    const frac = renderLatexToMathML('\\Delta G = \\frac{\\hbar \\omega}{2} + \\sum_{i=1}^{N} \\alpha_i', false)
    expect(frac).toContain('display="inline"')
    expect(frac).toContain('<mfrac>')
    expect(frac).toContain('<munderover><mo>∑</mo>')
    expect(frac).toContain('<mi>Δ</mi>')
    expect(frac).toContain('<mi>ℏ</mi>')
    expect(frac).toContain('<mi>α</mi>')

    const xss = renderLatexToMathML('\\text{<script>alert(1)</script>}', false)
    expect(xss).not.toContain('<script>')
    expect(xss).toContain('&lt;script&gt;')
  })
})
