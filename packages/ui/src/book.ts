import {
  computeWordStats,
  diffWords,
  entryFromText,
  withParagraphs,
  type Chapter,
  type DiffToken,
  type Entry,
  type ParallelSource,
} from '../../core/src/browser'

export type { Chapter, Entry, DiffToken, ParallelSource }

export function makeChapter(
  n: number,
  title: string,
  beat = '',
  paragraphs = [''],
  meta?: { storyTime?: number; storyTimeLabel?: string; pov?: string },
): Chapter {
  const id = 'ch-' + String(n).padStart(3, '0')
  const headerLines = [
    '---',
    'id: ' + id,
    'title: ' + JSON.stringify(title),
    'volumeId: vol-01',
    'order: ' + n,
  ]
  if (meta?.storyTime !== undefined) headerLines.push('storyTime: ' + meta.storyTime)
  if (meta?.storyTimeLabel) headerLines.push('storyTimeLabel: ' + JSON.stringify(meta.storyTimeLabel))
  if (meta?.pov) headerLines.push('pov: ' + JSON.stringify(meta.pov))
  headerLines.push('status: drafting', '---', '')
  const header = headerLines.join('\n')
  return {
    id,
    title,
    beat,
    header,
    paragraphs,
    dismissed: [],
    ...(meta?.storyTime !== undefined ? { storyTime: meta.storyTime } : {}),
    ...(meta?.storyTimeLabel ? { storyTimeLabel: meta.storyTimeLabel } : {}),
    ...(meta?.pov ? { pov: meta.pov } : {}),
  }
}

export const book: Chapter[] = [
  makeChapter(
    1,
    '断桥听雪',
    '雪夜初遇苏晴，玉简发烫',
    [
      '朔风卷着碎雪扑在青石桥栏上，发出细密而干涩的沙沙声。林风凝神压住经脉，宗门铁律「灵力不得离体三丈」在寒夜里尤显森严。袖口内侧，那枚边缘崩裂的残缺玉简正随着呼吸微弱发烫。',
      '桥头灯笼在风里晃了一晃，一道素白身影踏雪而来。林风双手平举青钢剑迎向阶前，袖中左臂寒毒却猛地一滞，指节泛白。',
      '来人正是内门执事苏晴，肩头落了薄薄一层霜白。她目光掠过他刻意垂下的左袖，微笑着开口说道：“师弟深夜独坐断桥，倒真是好兴致。”',
      '“师姐巡山辛苦。”林风起身拱手，桥下冰河呜咽，远山钟声被风撕成零星余韵，掌心里的残缺玉简忽然沉了一分。',
      '苏晴绕过他，俯身去看桥面上的雪。两行脚印从镇口一路上了桥，到了断口，只余一行折回来。',
      '“还有个人呢？”',
      '林风没有答话。桥下的冰层深处，有人极轻地叩了三下。隔了一会儿，他袖中的玉简也跟着响了三声。',
      '苏晴把灯笼递给他，解下腰间的绳索，打了个活扣。',
      '“拿稳了。”她说。',
    ],
    { storyTime: 1, storyTimeLabel: '第一年冬 · 初雪夜', pov: '林风' },
  ),
  makeChapter(
    2,
    '寒毒暗涌',
    '外门药堂试探，左臂寒毒反扑',
    [
      '天刚蒙蒙亮，药堂外的雪还没扫。林风抬手叩门，指节碰上门环，竟连一点声响也没听见。',
      '他低头看去。掌心凝出一层薄霜，沿着铜环悄然爬上了门缝。',
      '“进来吧。别把我的锁也冻了。”',
      '门后传来苏晴的声音。她的白衣搭在火盆边，衣摆还在滴水。桌上并排放着两枚玉简，一枚是昨夜林风交到她手里的，另一枚，缺口恰好相反。',
      '“桥下捞的？”',
      '苏晴摇头，把一张陈旧的药方压在案上。纸上的字迹很熟。林风只看了一眼，就把左手背到了身后。',
    ],
    { storyTime: 2, storyTimeLabel: '第一年冬 · 次日晨', pov: '林风' },
  ),
  makeChapter(
    3,
    '外门小比',
    '剑台初试锋芒，苏晴暗中观战',
    [
      '第三通鼓响，剑台四角的铜铃同时静了下来。',
      '轮到林风上台，日头已经越过东边的剑阁。台下弟子纷纷让出一条道来，只因他们看见他腰间空空，手上也没有剑。',
      '他在台心站定，朝对面借了半截竹枝。',
      '高楼帘后，苏晴搁下了茶盏。',
    ],
    { storyTime: 3, storyTimeLabel: '第一年冬 · 三日后小比', pov: '林风' },
  ),
  makeChapter(
    4,
    '寒崖旧事',
    '倒叙一月前寒崖试剑误触残阵，埋下寒毒之因',
    [
      '一月前的寒崖还未封雪。林风尚在炼气大圆满门槛前徘徊，提着木剑沿着碎石栈道拾级而上。',
      '石缝里嵌着半截被霜锈蚀的阵纹，他俯身去扶摇摇欲坠的界碑，一股森寒之气倏然钻进左腕。',
      '那时他尚未见过断桥下的叩击，也不曾听过苏晴提起旧年巡山卷宗。',
    ],
    { storyTime: -30, storyTimeLabel: '一月前 · 寒崖试剑（倒叙）', pov: '林风' },
  ),
]

export const lore: Entry[] = [
  {
    id: 'lin-feng',
    name: '林风',
    kind: '人物',
    category: 'character',
    summary: '外门剑修 · 筑基初期',
    detail: '左臂寒毒未清。寒毒自左腕顺经脉上行三寸，凡运剑过猛，必致指节冻僵，难以合拢。',
    origin: '第一章 · 断桥听雪',
    aliases: ['林师兄'],
    timeline: [
      {
        id: 'ev-lin-cliff',
        kind: 'state',
        chapter: 'ch-004',
        storyTime: -30,
        storyTimeLabel: '一月前 · 寒崖',
        summary: '寒崖试剑误触残阵，寒毒初入左腕',
        fields: { 境界: '炼气大圆满', 伤势: '左腕初染寒气', 位置: '青云宗寒崖' },
        sourceLine: 1,
      },
      {
        id: 'ev-lin-bridge',
        kind: 'state',
        chapter: 'ch-001',
        storyTime: 1,
        storyTimeLabel: '初雪夜 · 断桥',
        summary: '断桥雪夜左臂寒毒未清，只能右手单持青钢剑',
        fields: { 境界: '筑基初期', 伤势: '左臂寒毒未清', 位置: '青云镇断桥' },
        sourceLine: 1,
      },
      {
        id: 'ev-lin-secret',
        kind: 'knowledge',
        chapter: 'ch-003',
        storyTime: 3,
        storyTimeLabel: '三日后 · 小比',
        summary: '小比后得知冰河下被困者乃十年前旧派剑首',
        keyword: '旧派剑首',
        sourceLine: 3,
      },
      {
        id: 'ev-lin-main-item',
        kind: 'item',
        chapter: 'ch-003',
        storyTime: 3,
        branch: 'main',
        summary: '主线剑台获赐青莲剑穗',
        keyword: '青莲剑穗',
        sourceLine: 2,
      },
      {
        id: 'ev-lin-heihua-item',
        kind: 'item',
        chapter: 'ch-003',
        storyTime: 3,
        branch: 'story/heihua',
        summary: '黑化支线夜夺赤煞残刃',
        keyword: '赤煞残刃',
        sourceLine: 2,
      },
    ],
    variants: [
      {
        id: 'ch-001',
        label: '初遇态 (ch-001)',
        locus: '断桥听雪',
        text: '筑基初期，左臂中寒毒未清，只能以右手单手持青钢剑，袖藏半枚残缺玉简。',
      },
      {
        id: 'ch-003',
        label: '小比态 (ch-003)',
        locus: '外门小比',
        text: '筑基初期，弃佩剑不用，借半截竹枝以身法卸力，避免寒毒顺剑气反噬心脉。',
      },
    ],
  },
  {
    id: 'su-qing',
    name: '苏晴',
    kind: '人物',
    category: 'character',
    summary: '内门执事 · 筑基后期',
    detail: '青云宗戒律堂执事，随身携带霜雪令与青锋剑。奉命追查断桥一带失踪的巡山弟子。',
    origin: '第一章 · 断桥听雪',
    relations: [{ kind: 'dependsOn', target: '灵力不得离体三丈', label: '执掌宗门戒律巡查' }],
  },
  {
    id: 'yujian',
    name: '残缺玉简',
    kind: '伏笔',
    category: 'foreshadowing',
    summary: '断桥遗物 · 尚未回收',
    detail: '玄黑玉简上刻着非青云宗制式的古篆。缺口处留有半道剑痕，遇寒反热，能应和桥下的叩击声。',
    origin: '第一章埋下 · 预计第十五章回收',
    relations: [{ kind: 'supports', target: '林风', label: '潜藏剑诀残篇与桥下秘辛' }],
  },
  {
    id: 'rule-3zhang',
    name: '灵力不得离体三丈',
    kind: '门规',
    category: 'rule',
    summary: '青云宗戒律 · 第二卷',
    detail: '巡山弟子下山入镇，不得在凡人居所外放灵力。三丈以内，唯护身、救人二事可破例。',
    origin: '戒律第二卷 · 第三条',
  },
]

export const scholarlyBook: Chapter[] = [
  makeChapter(
    1,
    '先验统觉的 A/B 版重构与异化手稿对读',
    '核对 KrV A107/B131 论证链与 MEGA2 译名分歧',
    [
      '## 1.1 从三重综合到“我思”伴随原理',
      '康德在《纯粹理性批判》两版先验演绎中完成了论证重心的位移：第一版侧重想象力在直观中的主观三重综合，而第二版则将先验统觉置于一切知性运用的最高点 [@krv-apperception#B版 (1787):B131]。离开纯粹直观提供的时空杂多形式，范畴便无从获得感性落点。',
      '> “我思”必须能够伴随我的一切表象；否则，就会有某种东西在我里面被表象，却完全不能被思维 [@krv-apperception#B版 (1787):B131]。',
      '这一先验综合命题直接回应了休谟怀疑论对因果必然性的消解，并为范畴的客观有效性奠定演绎前提。与之形成跨时代呼应的是，青年马克思在巴黎手稿中区分了劳动的对象化（Vergegenständlichung）与 [[异化#1844年手稿]]，而在《资本论》定稿中进一步推进为商品拜物教结构分析。',
    ],
  ),
  makeChapter(
    2,
    'CsPbI3 钙钛矿相变与 HSE06 带隙计算',
    '校验 300 K 退火模拟结果 JSON/CSV 与正文数值一致性',
    [
      '## 2.1 电子结构与晶格弛豫结果',
      '基于第一性原理平面波计算（截断能 $E_{\\text{cut}} = 520\\,\\text{eV}$），我们对 $\\alpha\\text{-CsPbI}_3$ 在 $300\\,\\text{K}$ 退火晶格下的能带结构进行了自洽求解。相比标准 GGA-PBE 低估带隙的倾向，引入自旋轨道耦合后的杂化泛函计算表明体系带隙 $E_g$ 展宽至 1.42 eV [@eg-300k]，与光致发光实验谱吻合。',
      '$$\nE_g^{\\text{HSE06+SOC}} = E_{\\text{CBM}} - E_{\\text{VBM}} = 1.38\\,\\text{eV}\n$$',
      '同步粉末衍射模拟显示 $(110)$ 晶面主衍射峰位于 [14.12 °][xrd-alpha]，未观察到黄相 $\\delta\\text{-CsPbI}_3$ 杂峰。',
      '[xrd-alpha]: results/xrd_peaks.csv#xrd-alpha',
    ],
  ),
]

export const scholarlyLore: Entry[] = [
  entryFromText(
    [
      '---',
      'id: krv-apperception',
      'name: 先验统觉',
      'type: source',
      'originalTerm: transzendentale Apperzeption',
      'summary: 康德先验演绎最高原理 · KrV A107 / B131',
      'dependsOn: [krv-intuition]',
      'contradicts: [hume-skepticism]',
      '---',
      '纯粹自我意识的本源综合统一，是一切经验对象得以可能并服从范畴的最高先验条件。',
      '',
      '## A版 (1781) · KrV A106–107',
      '一切必然性任何时候都以先验条件为根据。因此必须有一个先验的根据作为意识统一性的基础，即先验统觉在把握、再生产与概念认定的三重综合中构成经验对象的统一。',
      '',
      '## B版 (1787) · KrV B131–132',
      '“我思”必须能够伴随我的一切表象；否则，就会有某种东西在我里面被表象，却完全不能被思维。这种表象乃是一种自发性的行动，我称之为纯粹统觉，以区别于经验性的统觉。',
      '',
      '## 德文原文 · AA III 108',
      'Das: Ich denke, muß alle meine Vorstellungen begleiten können; denn sonst würde etwas in mir vorgestellt werden, was gar nicht gedacht werden könnte.',
    ].join('\n'),
    'krv-apperception',
    'sources/krv-apperception.md',
  ),
  entryFromText(
    [
      '---',
      'id: krv-intuition',
      'name: 纯粹直观',
      'type: concept',
      'originalTerm: reine Anschauung (Raum und Zeit)',
      'summary: 先验感性论前提 · KrV A20/B34',
      '---',
      '空间与时间作为感性杂多的纯形式，为知性综合提供先天感性杂多，单独的范畴若无直观充实则为空洞思维形式。',
    ].join('\n'),
    'krv-intuition',
    'entities/concepts/krv-intuition.md',
  ),
  entryFromText(
    [
      '---',
      'id: category-validity',
      'name: 范畴的客观有效性',
      'type: proposition',
      'originalTerm: objektive Gültigkeit der Kategorien',
      'summary: 先验演绎核心结论 · KrV B143',
      'dependsOn: [krv-apperception, krv-intuition]',
      '---',
      '知性纯概念之所以对一切经验对象具有先天客观有效性，正因为唯有通过统觉的综合统一将感性直观杂多纳入范畴之下，经验对象才得以构成。',
    ].join('\n'),
    'category-validity',
    'entities/concepts/category-validity.md',
  ),
  entryFromText(
    [
      '---',
      'id: hume-skepticism',
      'name: 休谟怀疑论',
      'type: concept',
      'originalTerm: Humean Custom & Association',
      'summary: 经验论反题 · 否认因果先天必然性',
      '---',
      '将因果律还原为多次重复观察养成的主观习惯联想，否认综合判断具有普遍必然的先天根据。',
    ].join('\n'),
    'hume-skepticism',
    'entities/concepts/hume-skepticism.md',
  ),
  entryFromText(
    [
      '---',
      'id: marx-alienation',
      'name: 异化',
      'type: source',
      'originalTerm: Entfremdung / Entäußerung',
      'explicit: true',
      'summary: 马克思政治经济学批判核心范畴 · MEGA2 I/2',
      '---',
      '注意区分黑格尔式的对象化（Vergegenständlichung）、外化（Entäußerung）与历史特定形态下的异化（Entfremdung）。（已开启 explicit 防日常短词误伤）',
      '',
      '## 1844年手稿 · MEGA2 I/2',
      '劳动所生产的对象，即劳动的产品，作为一种异己的存在物，作为不依赖于生产者的力量，同劳动相对立。工人在劳动中耗费的力量越多，他亲手创造出来反对自身的、异己的对象世界的力量就越大。',
      '',
      '## 资本论第一卷 · MEW 23',
      '商品形式的奥秘不过在于：商品形式在人们面前把人们本身劳动的社会性质反映成劳动产品本身的物的性质，反映成这些物的天然的社会属性（商品拜物教性质）。',
    ].join('\n'),
    'marx-alienation',
    'sources/marx-alienation.md',
  ),
  {
    ...entryFromText(
      [
        '---',
        'id: eg-300k',
        'name: CsPbI3 带隙计算集',
        'type: data',
        'originalTerm: E_g (α-CsPbI3, 300 K)',
        'summary: VASP 6.4 第一性原理结果 · results/perovskite_300k.json',
        'dataFile: results/perovskite_300k.json',
        'dataKey: bandgap_ev',
        'unit: eV',
        'generatedBy: simulations/calc_dos.py',
        '---',
        '300 K 分子动力学弛豫晶格下的高对称 K 点能带带隙对比。',
        '',
        '## PBE 泛函 · run_02',
        'ENCUT = 520 eV, K-mesh 6×6×6（无杂化修正）：计算直接带隙 E_g = 1.14 eV，明显低于实验值。',
        '',
        '## HSE06+SOC · run_04',
        'ENCUT = 520 eV, α = 0.25 杂化交换 + 自旋轨道耦合：最新收敛带隙 E_g = 1.38 eV（修正了旧晶格下的 1.42 eV）。',
      ].join('\n'),
      'eg-300k',
      'results/perovskite_300k.json',
    ),
    dataBindings: [
      {
        id: 'bandgap_ev',
        file: 'results/perovskite_300k.json',
        key: 'bandgap_ev',
        label: 'HSE06+SOC 带隙 E_g',
        unit: 'eV',
        value: 1.42,
        liveValue: 1.38,
        generatedBy: 'simulations/calc_dos.py',
      },
    ],
  },
  {
    ...entryFromText(
      [
        '---',
        'id: xrd-alpha',
        'name: α-CsPbI3 (110) 主衍射峰',
        'type: data',
        'originalTerm: 2θ (Cu Kα)',
        'summary: 粉末衍射模拟数据 · results/xrd_peaks.csv',
        'dataFile: results/xrd_peaks.csv',
        'dataKey: alpha.angle_deg',
        'unit: °',
        'dependsOn: [eg-300k]',
        '---',
        '300 K 立方钙钛矿相 (110) 特征衍射峰位与相对强度。',
      ].join('\n'),
      'xrd-alpha',
      'results/xrd_peaks.csv',
    ),
    dataBindings: [
      {
        id: 'angle_deg',
        file: 'results/xrd_peaks.csv',
        key: 'alpha.angle_deg',
        label: '(110) 衍射角 2θ',
        unit: '°',
        liveValue: 14.12,
        generatedBy: 'simulations/sim_xrd.py',
      },
    ],
  },
]

export type Change = { from: string; to: string; why: string }

export const suggestions: Change[] = [
  {
    from: '林风双手平举青钢剑迎向阶前',
    to: '林风右手提剑，横在阶前',
    why: '林风左臂寒毒未清。让他改用右手，和下一句的伤势呼应。',
  },
  { from: '微笑着开口说道', to: '眉梢微沉', why: '让苏晴的目光停在左袖上，给这句寒暄添一点试探。' },
  { from: '竟连一点声响也没听见', to: '铜环竟哑了', why: '突出触碰门环时的异样，让下一段的薄霜来解释。' },
  { from: '同时静了下来', to: '齐齐收了声', why: '用铜铃的余响衬托开场前的寂静。' },
]

export const scholarlySuggestions: Change[] = [
  {
    from: '第一版侧重想象力在直观中的主观三重综合，而第二版则将先验统觉置于一切知性运用的最高点',
    to: 'A 版侧重想象力的主观三重综合，B 版则将统觉的本源综合统一确立为知性运用的最高原理',
    why: '统一采用学界通行 A/B 版简称，并对齐康德 B134 节“本源综合统一”原词。',
  },
  {
    from: '带隙展宽至 1.42 eV [@eg-300k]',
    to: '带隙展宽至 1.38 eV [@eg-300k]',
    why: '同步 results/perovskite_300k.json (run_04) 晶格弛豫后的最新收敛值 1.38 eV。',
  },
]

export const branches: Change[] = [
  {
    from: '林风凝神压住经脉，宗门铁律「灵力不得离体三丈」在寒夜里尤显森严。',
    to: '林风任由阴寒灵气逆冲心脉。宗门铁律「灵力不得离体三丈」，他今夜偏要试一试。',
    why: '打破门规',
  },
  {
    from: '“师姐巡山辛苦。”林风起身拱手',
    to: '林风忽然觉得这满山清规可笑至极。若忍让只换来步步紧逼，今夜这柄青钢剑，便不必再顾忌同门之谊。他把剑往前送了半寸',
    why: '心生杀念',
  },
  { from: '他低头看去。', to: '他早已知道门后是谁，仍把余下的寒气尽数逼向指尖。', why: '主动试探' },
  {
    from: '他在台心站定，朝对面借了半截竹枝。',
    to: '他立在台心，将藏在袖中的玉简捏了个粉碎。',
    why: '破釜沉舟',
  },
]

export function buildBranchParagraphs(chapter: Chapter, branchEdits: Change[]): string[] {
  return chapter.paragraphs.map((p) => {
    let out = p
    for (const b of branchEdits) {
      if (out.includes(b.from)) out = out.replace(b.from, b.to)
    }
    return out
  })
}

export function chapterNo(n: number) {
  const digits = '零一二三四五六七八九'
  const tens = Math.floor(n / 10)
  const num =
    n < 10
      ? digits[n]
      : n < 100
        ? (tens === 1 ? '' : digits[tens]) + '十' + (n % 10 ? digits[n % 10] : '')
        : String(n)
  return '第' + num + '章'
}

export function wordCount(chapter: Chapter) {
  return computeWordStats(chapter.paragraphs).hanChars
}

export function markdown(chapter: Chapter) {
  return withParagraphs(chapter, chapter.paragraphs)
}

export function locate(chapter: Chapter, change: Change) {
  const rows = chapter.paragraphs
  const line = rows.findIndex((s) => s.includes(change.from))
  if (line < 0 || line !== rows.findLastIndex((s) => s.includes(change.from))) return
  const start = rows[line].indexOf(change.from)
  if (start !== rows[line].lastIndexOf(change.from)) return
  const pos = rows.slice(0, line).reduce((n, p) => n + p.length + 2, 1) + start
  return { line, start, pos, end: pos + change.from.length, change }
}
export type Match = NonNullable<ReturnType<typeof locate>>

export function diff(change: Change) {
  return diffWords(change.from, change.to)
}

export function entitySeedMarkdown(entry: Entry): string {
  const lines: string[] = ['---']
  if (entry.id) lines.push(`id: ${entry.id}  # 唯一编号`)
  lines.push(`name: ${JSON.stringify(entry.name)}`)
  if (entry.category && entry.category !== 'other') {
    lines.push(`type: ${entry.category}`)
  } else if (entry.kind) {
    lines.push(`kind: ${JSON.stringify(entry.kind)}`)
  }
  if (entry.originalTerm) lines.push(`originalTerm: ${JSON.stringify(entry.originalTerm)}`)
  if (entry.aliases?.length) {
    lines.push(`aliases: [${entry.aliases.map((a) => JSON.stringify(a)).join(', ')}]`)
  }
  if (entry.explicit) lines.push('explicit: true')
  if (entry.availableFromChapter) lines.push(`availableFromChapter: ${entry.availableFromChapter}`)
  if (entry.summary) lines.push(`summary: ${JSON.stringify(entry.summary)}`)
  if (entry.status) lines.push(`status: ${JSON.stringify(entry.status)}`)
  if (entry.origin) lines.push(`origin: ${JSON.stringify(entry.origin)}  # 保留字段`)
  if (entry.category === 'character') {
    lines.push('role: "示例扩展字段"  # 未知字段保存时应原样保留')
    lines.push('currentState:')
    lines.push(`  realm: ${JSON.stringify(entry.name === '苏晴' ? '筑基后期' : '筑基初期')}  # 境界注释`)
    if (entry.name === '林风') {
      lines.push('  health: "左臂寒毒未清"')
    }
  }
  if (entry.relations?.length) {
    lines.push('relations:')
    for (const r of entry.relations) {
      lines.push(`  - kind: ${r.kind}`)
      lines.push(`    target: ${JSON.stringify(r.target)}`)
      if (r.label) lines.push(`    label: ${JSON.stringify(r.label)}`)
    }
  }
  if (entry.timeline?.length) {
    lines.push('timeline:')
    for (const ev of entry.timeline) {
      lines.push(`  - id: ${ev.id}`)
      lines.push(`    kind: ${ev.kind}`)
      if (ev.chapter) lines.push(`    chapter: ${ev.chapter}`)
      if (ev.storyTime !== undefined) lines.push(`    storyTime: ${ev.storyTime}`)
      if (ev.storyTimeLabel) lines.push(`    storyTimeLabel: ${JSON.stringify(ev.storyTimeLabel)}`)
      if (ev.branch) lines.push(`    branch: ${ev.branch}`)
      lines.push(`    summary: ${JSON.stringify(ev.summary)}`)
      if (ev.keyword) lines.push(`    keyword: ${JSON.stringify(ev.keyword)}`)
      if (ev.sourceLine !== undefined) lines.push(`    sourceLine: ${ev.sourceLine}`)
      if (ev.fields && Object.keys(ev.fields).length > 0) {
        lines.push('    fields:')
        for (const [k, v] of Object.entries(ev.fields)) {
          lines.push(`      ${k}: ${JSON.stringify(v)}`)
        }
      }
    }
  }
  lines.push('---')
  if (entry.variants && entry.variants.length >= 2) {
    const blocks = entry.variants.map((v) => {
      const head = v.locus ? `## ${v.label} · ${v.locus}` : `## ${v.label}`
      return `${head}\n${v.text}`
    })
    return `${lines.join('\n')}\n${blocks.join('\n\n')}\n`
  }
  return `${lines.join('\n')}\n${entry.detail}\n`
}
