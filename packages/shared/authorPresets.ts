// Pure shared preset definitions for NovelCraft onboarding, layout, typography,
// genre/discipline templates, SillyTavern preferences, model providers, and silent tickets.
// Zero Node.js, DOM, or VS Code imports so @novelcraft/ui, @novelcraft/core, and @novelcraft/vscode-ext can share it.

export const authorLayouts = ['focus', 'desk', 'research', 'ide'] as const
export type AuthorLayout = typeof authorLayouts[number]

export const creatorPersonas = ['light', 'webnovel', 'scholar'] as const
export type CreatorPersona = typeof creatorPersonas[number]
export const creatorPersona = {
  light: { label: '纯粹手写', layout: 'focus', quoteStyle: 'corner', history: '本地时光机存档', genre: 'lightNovel' },
  webnovel: { label: '长篇网文', layout: 'desk', quoteStyle: 'curly', history: '独立 Git 版本历史', genre: 'xianxia' },
  scholar: { label: '深度考据', layout: 'research', quoteStyle: 'curly', history: '独立 Git 版本历史', genre: 'historical' },
} as const satisfies Record<CreatorPersona, {
  label: string; layout: AuthorLayout; quoteStyle: QuoteStyleKind; history: string; genre: GenreKey
}>
export const lightCardModes = ['blank', 'simple', 'memo'] as const
export type LightCardMode = typeof lightCardModes[number]
export const citationModes = ['inline', 'footnote'] as const
export type CitationMode = typeof citationModes[number]

export const layoutMeta: Record<AuthorLayout, { label: string; desc: string; detail: string }> = {
  focus: {
    label: '纯粹中文极简',
    desc: '收起原生侧栏与底栏',
    detail: '进入时只留正文，按 Esc 唤出顶栏，从「更多」找回书稿侧栏。',
  },
  desk: {
    label: '标准小说工作台',
    desc: '卷章树 + 居中书页',
    detail: '左侧保留中文卷章与设定卡片树，底部按需展开资料与改稿抽屉，兼顾专注与查证。',
  },
  research: {
    label: '双栏考据与对读',
    desc: '右侧查阅资料与原典',
    detail: '正文默认开启段号与考据标注，按需从右侧展开原典、实验数据或改稿任务。',
  },
  ide: {
    label: '极客全功能 IDE',
    desc: '协同原生侧栏与终端',
    detail: '保留宿主原生资源管理器、Git 与底栏终端，方便配合外部 Agent、脚本与多仓库写作。',
  },
}

export const paperNames = {
  host: '跟随 IDE 原生配色',
  ink: '墨玉深色',
  antigravity: 'Antigravity 深色',
  tokyo: 'Tokyo Night',
  solarized: 'Solarized 深青',
  daylight: 'Google 清亮浅色',
  sakura: '樱雾柔紫',
  xuan: '宣纸暖白',
  ivory: '霜白素笺',
  parchment: '羊皮古卷',
} as const
export type PaperTheme = keyof typeof paperNames

export const fontNames = {
  song: '思源宋体',
  kai: '霞鹜文楷',
  sans: '现代黑体',
  mono: '宿主等宽/编辑字',
} as const
export type FontKind = keyof typeof fontNames

export const measureNames = {
  narrow: '专注窄版 (34字)',
  standard: '标准书页 (40字)',
  wide: '宽屏考据 (48字)',
  fluid: '自适应宽幅',
} as const
export type MeasureKind = keyof typeof measureNames

export const paragraphGapNames = {
  compact: '紧凑',
  normal: '标准',
  airy: '疏朗',
} as const
export type ParagraphGapKind = keyof typeof paragraphGapNames

export const quoteStyleNames = {
  curly: '弯引号 “”‘’',
  corner: '直角引号 「」『』',
} as const
export type QuoteStyleKind = keyof typeof quoteStyleNames

export const markModeNames = {
  immerse: '沉浸素净',
  write: '写作点线',
  research: '考据高亮',
} as const
export type MarkModeKind = keyof typeof markModeNames

export const creativeModes = ['novel', 'academic', 'hybrid'] as const
export type CreativeMode = typeof creativeModes[number]

export const creativeModeMeta: Record<CreativeMode, { label: string; desc: string }> = {
  novel: { label: '长篇小说', desc: '人物、世界观、伏笔台账与剧情线隔离' },
  academic: { label: '学术与原典考据', desc: '多版本引文、公式、实验数据漂移核对' },
  hybrid: { label: '历史·硬科幻混合考据', desc: '同时启用设定卡、原典引证与数值参数校验' },
}

export type GenreStateField = { key: string; label: string; sample: string }
export type GenrePreset = {
  label: string
  short: string
  desc: string
  stateFields: GenreStateField[]
  starterConceptTitle: string
  starterConceptBody: string
  styleHint: string
}

export const genreKeys = [
  'xianxia',
  'wuxia',
  'historical',
  'eldritch',
  'hardScifi',
  'cyberpunk',
  'mystery',
  'westernFantasy',
  'lightNovel',
  'realistic',
  'freeform',
] as const
export type GenreKey = typeof genreKeys[number]

export const genrePresets: Record<GenreKey, GenrePreset> = {
  xianxia: {
    label: '东方仙侠·修真',
    short: '仙侠',
    desc: '境界体系、功法法宝与宗门因果',
    stateFields: [
      { key: 'realm', label: '境界', sample: '炼气期三层' },
      { key: 'sect', label: '宗门/阵营', sample: '青云宗外门' },
      { key: 'health', label: '伤势/灵力', sample: '经脉暗伤未愈' },
      { key: 'artifact', label: '本命法宝', sample: '残缺玉简' },
    ],
    starterConceptTitle: '修行境界与灵气法则',
    starterConceptBody: '## 境界阶梯\n- 炼气、筑基、金丹、元婴……\n\n## 代价与约束\n- 每次破境须交代资源消耗与心魔/反噬代价。\n- 战力与跨阶对敌须前后一致。',
    styleHint: '斗法重招式取舍与灵力代价，少用空泛形容词堆砌威压。',
  },
  wuxia: {
    label: '传统武侠',
    short: '武侠',
    desc: '门派绝学、江湖名望与恩怨信物',
    stateFields: [
      { key: 'martial', label: '武功路数', sample: '青萍剑法' },
      { key: 'faction', label: '门派/帮会', sample: '散修江湖客' },
      { key: 'injury', label: '伤势', sample: '左肩旧箭伤' },
      { key: 'token', label: '信物', sample: '半枚铜鱼符' },
    ],
    starterConceptTitle: '江湖势力与武学规矩',
    starterConceptBody: '## 门派格局\n- 记录名门、世家、黑道与官府之间的掣肘。\n\n## 出手分寸\n- 兵器、地形与体力消耗均影响胜负。',
    styleHint: '行文留白克制，动作短促有力，对话见人物风骨与机锋。',
  },
  historical: {
    label: '历史架空·考据',
    short: '历史',
    desc: '官制典章、年号舆地与粮饷兵略',
    stateFields: [
      { key: 'title', label: '官职/爵位', sample: '从七品司户参军' },
      { key: 'faction', label: '派系/籍贯', sample: '河东寒门' },
      { key: 'location', label: '驻地', sample: '临江州' },
      { key: 'reputation', label: '声望/把柄', sample: '掌握旧案账册' },
    ],
    starterConceptTitle: '年表官制与礼法舆地',
    starterConceptBody: '## 政制与赋税\n- 记录朝堂中枢、地方军政、盐铁漕运与历法制度。\n\n## 时代禁忌\n- 称谓、器物、作物与度量衡须核对时代边界。',
    styleHint: '器物、礼制、公文与称谓贴合时代语境，避免现代网络流行语出戏。',
  },
  eldritch: {
    label: '诡秘·克苏鲁奇幻',
    short: '诡秘',
    desc: '序列途径、理智污染与禁忌仪式',
    stateFields: [
      { key: 'pathway', label: '途径/序列', sample: '序列9 · 占卜家' },
      { key: 'sanity', label: '理智/污染度', sample: '低语轻微侵蚀' },
      { key: 'anchor', label: '锚点/执念', sample: '怀表与旧信' },
      { key: 'secret', label: '知情禁忌', sample: '不知幕后教会真相' },
    ],
    starterConceptTitle: '超凡途径与理智代价',
    starterConceptBody: '## 晋升与失控\n- 每次接触高阶神秘知识须记录理智代价与异常征兆。\n\n## 隐秘组织\n- 区分凡人社会表层秩序与里世界地下集市。',
    styleHint: '多用感官错位与克制的细节营造寒意，慎用廉价尖叫与直白解说。',
  },
  hardScifi: {
    label: '硬科幻·太空',
    short: '硬科幻',
    desc: '轨道参数、物理定律与文明社会学',
    stateFields: [
      { key: 'role', label: '岗位/权限', sample: '轨道导航长' },
      { key: 'location', label: '所在舰船/站', sample: '苍鹭号 · 离心环B' },
      { key: 'resource', label: '生命/补给约束', sample: '反应工质余量 18%' },
      { key: 'knowledge', label: '已知情报', sample: '仅掌握延时 telemetry' },
    ],
    starterConceptTitle: '物理约束与航行参数',
    starterConceptBody: '## 关键常数\n- 通信光速延迟、推进比冲、辐射剂量与热耗散须前后一致。\n\n## 社会推演\n- 从稀缺资源（水、电力、散热、轨道窗口）反推制度冲突。',
    styleHint: '量值附单位，技术细节服务于人物困境，不做无依据的百科说教。',
  },
  cyberpunk: {
    label: '赛博朋克·废土',
    short: '赛博',
    desc: '义体排异、巨企阶层与灰市情报',
    stateFields: [
      { key: 'implant', label: '义体/改装', sample: '二手光学义眼' },
      { key: 'debt', label: '信用/债务', sample: '拖欠免疫抑制剂尾款' },
      { key: 'faction', label: '所属/委托方', sample: '底层中间人' },
      { key: 'trace', label: '暴露风险', sample: '旧身份芯片已注销' },
    ],
    starterConceptTitle: '巨企秩序与义体代价',
    starterConceptBody: '## 城市分层\n- 记录上城无菌区、下城霓虹街与城外废土的流通关系。\n\n## 技术代价\n- 义体须伴随维修、供电、排异与数据监控风险。',
    styleHint: '画面有冷雨、金属与广告反光的肌理，对话带街头简练与黑色幽默。',
  },
  mystery: {
    label: '都市悬疑·刑侦',
    short: '悬疑',
    desc: '精密时间线、物证链与不在场证明',
    stateFields: [
      { key: 'identity', label: '公开身份', sample: '法医助理' },
      { key: 'alibi', label: '案发不在场证明', sample: '21:10-21:40 地铁刷卡' },
      { key: 'clue', label: '关键知情线索', sample: '见过死者旧钥匙' },
      { key: 'motive', label: '潜在动机', sample: '暂未核实' },
    ],
    starterConceptTitle: '案件时间线与证据链',
    starterConceptBody: '## 核心诡计规则\n- 严格区分客观事实、目击者口供与推理假设。\n\n## 公平线索\n- 揭秘前须在正文中提前埋设可回查的物理证据。',
    styleHint: '信息释放精准克制，警惕角色无依据“灵感爆发”或上帝视角剧透。',
  },
  westernFantasy: {
    label: '西幻·领主种田',
    short: '西幻',
    desc: '领地经济、魔法成本与封臣盟约',
    stateFields: [
      { key: 'rank', label: '阶位/爵位', sample: '边境男爵' },
      { key: 'territory', label: '领地/人口', sample: '黑松镇 · 1400人' },
      { key: 'treasury', label: '财政/粮草', sample: '银币 320 / 够越冬' },
      { key: 'magic', label: '法术/天赋', sample: '低阶元素亲和' },
    ],
    starterConceptTitle: '领地账本与魔法生态',
    starterConceptBody: '## 经济与生产力\n- 跟踪粮食亩产、税率、商路与人口迁徙。\n\n## 政治盟约\n- 教会、王室、骑士团与商会的利益平衡。',
    styleHint: '用具体账目、工匠与气候变化体现发展，避免空喊口号式攀科技。',
  },
  lightNovel: {
    label: '轻小说·二次元',
    short: '轻小说',
    desc: '鲜明人设反差、高张力对手戏与轻快节奏',
    stateFields: [
      { key: 'archetype', label: '人设标签', sample: '毒舌理性派' },
      { key: 'bond', label: '核心羁绊', sample: '同桌兼搭档' },
      { key: 'quirk', label: '口癖/习惯', sample: '紧张时敲笔帽' },
      { key: 'secret', label: '隐藏反差', sample: '私下收集旧童话' },
    ],
    starterConceptTitle: '角色关系与日常舞台',
    starterConceptBody: '## 关系推进表\n- 记录角色称呼变化、误会节点与共同经历。\n\n## 节奏控制\n- 吐槽与认真切换干脆，情绪落地后适时留钩子。',
    styleHint: '对话轻快有辨识度，用动作与语气区分角色，不靠旁白贴标签。',
  },
  realistic: {
    label: '现实文学',
    short: '现实',
    desc: '生活肌理、人物弧光与时代情绪',
    stateFields: [
      { key: 'occupation', label: '职业/处境', sample: '县城书店店主' },
      { key: 'relation', label: '家庭/关系网', sample: '与长兄多年冷战' },
      { key: 'desire', label: '隐秘渴望', sample: '想保住老宅院' },
      { key: 'pressure', label: '现实阻力', sample: '拆迁补偿谈判' },
    ],
    starterConceptTitle: '时代背景与生活细节',
    starterConceptBody: '## 空间与年代\n- 记录街区变化、收入物价与代际语言习惯。\n\n## 人物弧光\n- 每次选择都带出无法两全的现实代价。',
    styleHint: '贴近生活实感，情绪藏在器物、账单与半句未说完的话里。',
  },
  freeform: {
    label: '自由原创·不限题材',
    short: '原创',
    desc: '轻量骨架，完全按自己的设定生长',
    stateFields: [
      { key: 'role', label: '身份', sample: '' },
      { key: 'location', label: '所在位置', sample: '' },
      { key: 'goal', label: '当前目标', sample: '' },
    ],
    starterConceptTitle: '世界核心设定',
    starterConceptBody: '## 核心规则\n- 在此记录你的世界底层设定、冲突来源与不可违背的边界。',
    styleHint: '保持个人语感，优先通过具体场景与动作交代信息。',
  },
}

export const povPresets = {
  thirdLimited: { label: '第三人称限知', desc: '紧贴当前主角视域，严防上帝视角越界' },
  multiPov: { label: '多视角群像', desc: '按章切换 POV，严格隔离各角色知情范围' },
  first: { label: '第一人称', desc: '强代入感与主观偏见，语气贴合讲述者' },
  omniscient: { label: '全知叙事', desc: '宏大历史与多线并进，适度俯瞰评述' },
} as const
export type PovPreset = keyof typeof povPresets

export const proseStyleKeys = ['crisp', 'classical', 'fastWeb', 'psychological', 'documentary'] as const
export type ProseStyleKey = typeof proseStyleKeys[number]
export const proseStylePresets: Record<ProseStyleKey, { label: string; hint: string }> = {
  crisp: { label: '冷峻白描', hint: '短句克制，删多余修饰词与副词，靠动词与物件落笔。' },
  classical: { label: '古典雅致', hint: '注重音韵节奏与意象留白，适度融入古意书面语而不生涩。' },
  fastWeb: { label: '快节奏推进', hint: '开篇切入冲突，段落短明，章末留有悬念或反馈节点。' },
  psychological: { label: '细腻心理', hint: '捕捉人物微表情、犹豫与潜台词，避免直接贴情绪标签。' },
  documentary: { label: '考据纪实', hint: '重事实链、时空坐标与术语准确，观点与史料明确分层。' },
}

export const antiAiLevels = ['off', 'standard', 'strict'] as const
export type AntiAiLevel = typeof antiAiLevels[number]
export const antiAiMeta: Record<AntiAiLevel, { label: string; desc: string }> = {
  off: { label: '关闭词库', desc: '不写入默认套话检测表，完全按自定义词表检查' },
  standard: { label: '标准去 AI 味', desc: '内置 12 条高频网文/AI 陈词，温和提示不强制' },
  strict: { label: '强力去 AI 味', desc: '内置 28 条总结腔、翻译腔与心理套话，全面巡检' },
}

export const STANDARD_AI_CLICHES: readonly string[] = [
  '嘴角勾起一抹不易察觉的弧度',
  '眼中闪过一丝不易察觉',
  '空气仿佛在这一刻凝固',
  '心中掀起了惊涛骇浪',
  '不禁陷入了沉思',
  '总而言之，综上所述',
  '值得注意的是',
  '不可否认的是',
  '就在这千钧一发之际',
  '仿佛有一双无形的大手',
  '他的目光变得深邃起来',
  '一种难以言喻的情绪',
]

export const STRICT_AI_CLICHES: readonly string[] = [
  ...STANDARD_AI_CLICHES,
  '微微颔首',
  '瞳孔骤然一缩',
  '骨节分明的手指',
  '嗓音低沉而富有磁性',
  '带着一丝玩味',
  '命运的齿轮开始转动',
  '这一刻，他终于明白',
  '从某种意义上来说',
  '毋庸置疑',
  '归根结底',
  '显而易见的是',
  '犹如一记重锤',
  '如同幽灵般',
  '嘴角微微上扬',
  '深深地吸了一口气',
  '空气中弥漫着',
]

export const disciplineKeys = ['humanities', 'stemSim', 'socialQuant', 'formalMath'] as const
export type DisciplineKey = typeof disciplineKeys[number]
export const academicDisciplines: Record<DisciplineKey, { label: string; desc: string; guide: string; sourceTitle: string; sourceBody: string }> = {
  humanities: {
    label: '文史哲原典校勘',
    desc: '多版本异文对读、页码锚定与考据辨伪',
    guide: '引用原典须标明底本、卷次与页码；异文并存时保留多版本对照，不混同转引与一手文献。',
    sourceTitle: '一手原典校勘说明',
    sourceBody: '## 原文\n记录底本原文与版本来源。\n\n## 异文与校注\n记录各本差异、年代线索与辨伪依据。',
  },
  stemSim: {
    label: '理工实验与数值仿真',
    desc: 'results/ 实盘数据绑定、单位量纲与派生公式核对',
    guide: '实验与仿真数值须附单位与有效数字；正文指标优先通过 results/ 数据绑定自动校核漂移。',
    sourceTitle: '实验条件与仿真假设',
    sourceBody: '## 输入参数\n记录边界条件、采样频率与仿真器版本。\n\n## 验证指标\n明确与实验结果的允许误差范围。',
  },
  socialQuant: {
    label: '社科定量与田野',
    desc: '样本口径、显著性陈述与受访者隐私脱敏',
    guide: '明确样本量、时间窗口与识别假设；田野材料需做匿名脱敏后再引用。',
    sourceTitle: '田野与样本口径记录',
    sourceBody: '## 样本边界\n记录抽样方法、样本量与缺失处理规则。\n\n## 脱敏说明\n所有个人可识别信息须替换代号。',
  },
  formalMath: {
    label: '数学与形式化推导',
    desc: '定义-引理-定理依赖链与 LaTeX 符号一致性',
    guide: '所有符号首次出现须给出定义与域；避免跳步，保留定理依赖与反例边界。',
    sourceTitle: '核心符号与前置引理',
    sourceBody: '## 符号表\n列出关键变量、空间与约束条件。\n\n## 依赖声明\n列出需要外部验证或形式化核对的引理。',
  },
}

export type ModelProviderPreset = {
  id: 'deepseekFlash' | 'openai' | 'siliconflow' | 'openrouter' | 'custom'
  label: string
  badge: string
  desc: string
  url: string
  model: string
}

export const modelProviderPresets: readonly ModelProviderPreset[] = [
  {
    id: 'deepseekFlash',
    label: 'DeepSeek Flash',
    badge: '快捷配置',
    desc: '直接输入密钥，适合短段改稿和试词',
    url: 'https://api.deepseek.com/chat/completions',
    model: 'deepseek-flash',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    badge: '可选模型',
    desc: '填写支持聊天补全的模型名和密钥',
    url: 'https://api.openai.com/v1/chat/completions',
    model: '',
  },
  {
    id: 'siliconflow',
    label: '硅基流动',
    badge: '可选模型',
    desc: '填写服务商提供的完整模型名和密钥',
    url: 'https://api.siliconflow.cn/v1/chat/completions',
    model: '',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter 聚合',
    badge: '可选模型',
    desc: '填写提供方与模型名，再输入密钥',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    model: '',
  },
  {
    id: 'custom',
    label: '自定义 HTTPS 端点',
    badge: '自由兼容',
    desc: '任意兼容 OpenAI Chat Completions 的 HTTPS 服务',
    url: '',
    model: '',
  },
]

export const silentCheckKinds = ['punctuation', 'cliche', 'timeline', 'foreshadow', 'dataDrift'] as const
export type SilentCheckKind = typeof silentCheckKinds[number]

export const silentCheckMeta: Record<SilentCheckKind, { label: string; desc: string }> = {
  punctuation: { label: '标点与引号规范', desc: '识别混合中英文段落内的 ... / -- 与引号不统一，跳过代码和公式' },
  cliche: { label: '禁用词与 AI 套话', desc: '对照 .novel/lexicon 词库静默标记高频套话与设定禁用词' },
  timeline: { label: '人物时间线防吃书', desc: '检查未生效词条、跨章状态矛盾与异线剧透引用' },
  foreshadow: { label: '伏笔超期提醒', desc: '扫描伏笔台账中超过预期回收章节仍未收束的条目' },
  dataDrift: { label: '实验数值与公式漂移', desc: '对比 results/ 实盘文件与派生公式，标记正文过时数值' },
}

export const silentTriggerModes = ['pause', 'save', 'manual'] as const
export type SilentTriggerMode = typeof silentTriggerModes[number]
export const silentTriggerMeta: Record<SilentTriggerMode, { label: string; desc: string }> = {
  pause: { label: '停笔 3 秒自动', desc: '仅本机 0-Token 检查，组词输入时绝不打断' },
  save: { label: '保存时检查', desc: '按下 Ctrl+S 保存当前章后静默生成待审候选' },
  manual: { label: '仅手动触发', desc: '完全关闭自动巡检，只在点选命令时核查' },
}

export const ticketPolicies = ['sessionQuiet', 'askEveryTime', 'localOnly'] as const
export type TicketPolicy = typeof ticketPolicies[number]
export const ticketPolicyMeta: Record<TicketPolicy, { label: string; desc: string }> = {
  sessionQuiet: {
    label: '会话内静默入队',
    desc: '首次发送时授权。本窗口同书、同剧情线和同一通道的后续委托免确认。可在「本书后台工单」撤销。停笔和保存不会外发。',
  },
  askEveryTime: {
    label: '每次外发前确认',
    desc: '每次点击后台处理都弹出预览清单，经您确认后才发起外部请求',
  },
  localOnly: {
    label: '仅本机巡检不外发',
    desc: '禁止从后台队列向任何外部模型发送文本，仅运行本地零成本检查',
  },
}

export const tokenBudgets = [2400, 4800, 8000] as const
export type TokenBudget = typeof tokenBudgets[number]
