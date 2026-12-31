import { useState } from 'react'
import {
  academicDisciplines, disciplineKeys, genreKeys, genrePresets, modelProviderPresets, povPresets, proseStyleKeys,
  proseStylePresets, silentCheckKinds, silentCheckMeta, ticketPolicies, ticketPolicyMeta, tokenBudgets,
  type CreatorPersona, type GenreKey, type PovPreset,
} from '../../../shared/authorPresets'
import { Check, ChevronDown } from '../symbols'
import { Chips, Group, PathField, Segments, TavernButton, Toggle, type SetupTools } from './SetupControls'
import { Cards } from './SetupSchematics'

export function PersonaStep({ tools, choose }: { tools: SetupTools; choose(persona: CreatorPersona): void }) {
  return <Cards label="主要写作方式" value={tools.value.persona} select={choose} items={[
    { key: 'light', title: '纯粹手写 · 轻小说与日常随笔', body: '收起侧栏，留一张干净的稿纸。想记人物和灵感时，再叫出小卡片。', note: '专注书页 · 直角引号' },
    { key: 'webnovel', title: '长篇网文 · 世界观与剧情设定', body: '在卷章间来回查阅，随手看人物、地点和伏笔。也能带上已有的酒馆卡。', note: '卷章与设定并排 · 角色口吻' },
    { key: 'scholar', title: '深度考据 · 历史与学术写作', body: '把正文和原典放在一起，核对引文、公式与数据。保留每条论断的来处。', note: '双栏对读 · 引证与实验' },
  ]}/>
}

function Voice({ tools }: { tools: SetupTools }) {
  const { value, change } = tools
  return <>
    <Toggle checked={value.tavern.strictKnowledge} label="防剧透 · 角色只知道亲历的事"
      set={strictKnowledge => change({ tavern: { ...value.tavern, strictKnowledge } })}/>
    <Toggle checked={value.tavern.voiceGuard} label="保留角色口癖"
      set={voiceGuard => change({ tavern: { ...value.tavern, voiceGuard } })}/>
    <Toggle checked={value.tavern.dialogueTension} label="优先用对话和动作推进情节"
      set={dialogueTension => change({ tavern: { ...value.tavern, dialogueTension } })}/>
  </>
}

function Brief({ tools, fields }: { tools: SetupTools; fields: ('style' | 'world' | 'role' | 'study')[] }) {
  const { value, change } = tools
  const names = { style: '行文习惯', world: '世界设定', role: '人物口吻', study: '引注约定' }
  return <details className="v5-detail">
    <summary>补充自己的偏好（选填）<ChevronDown/></summary>
    <div className="v5-block">
      <small>仅存在本机档案。新建时可选择写入新书，请勿填写密钥。</small>
      {fields.map(key => <label key={key}>{names[key]}
        <textarea maxLength={500} rows={2} value={value.brief[key]}
          onChange={e => change({ brief: { ...value.brief, [key]: e.target.value } })}/>
      </label>)}
    </div>
  </details>
}

function WritingExtras({ tools }: { tools: SetupTools }) {
  const { value, change } = tools
  const light = value.persona === 'light'
  return <details className="v5-detail">
    <summary>叙事视角与行文习惯<ChevronDown/></summary>
    <div className="v5-block">
      <Group label="视角">
        <Segments label="视角" choices={(Object.keys(povPresets) as PovPreset[]).map(key => [key,povPresets[key].label])}
          value={value.pov} select={pov => change({ pov })}/>
      </Group>
      <Group label="行文">
        <Chips label="行文" choices={proseStyleKeys.map(key => [key,key === 'documentary' && light ? '朴素纪实' : proseStylePresets[key].label])}
          value={value.proseStyles} select={proseStyles => change({ proseStyles })}/>
      </Group>
      <Group label="提醒套话">
        <Segments label="提醒套话" choices={[['off','关闭'],['standard','适中'],['strict','严格']]}
          value={value.antiAi} select={antiAi => change({ antiAi })}/>
      </Group>
      {light && <Voice tools={tools}/>}
      <Brief tools={tools} fields={['style','world','role']}/>
    </div>
  </details>
}

function StudyOptions({ tools }: { tools: SetupTools }) {
  const { value, change, send, state } = tools
  return <div className="v5-stack">
    <section className="v5-block">
      <strong>引注体例</strong>
      <Segments label="引注体例" value={value.citationMode} select={citationMode => change({ citationMode })}
        choices={[['inline','随文引注 [@卷次:页码]'],['footnote','脚注 [^1]']]}/>
      <strong>本机仿真程序（Python、MATLAB 等，选填）</strong>
      <PathField tools={tools} field="simulator" label="仿真程序" hint="只记录位置，不会运行"/>
      <strong>实验结果目录</strong>
      <PathField tools={tools} field="exchange" label="实验结果目录" hint="默认使用书内的 results 文件夹"/>
    </section>
    <details className="v5-detail">
      <summary>学科、核对方式与数据格式<ChevronDown/></summary>
      <div className="v5-block">
        <Chips label="学科方向" choices={disciplineKeys.map(key => [key,academicDisciplines[key].label])}
          value={value.disciplines} select={disciplines => change({ disciplines })}/>
        <Group label="核对要求"><Segments label="核对要求" value={value.academicStrictness}
          choices={[['standard','标准'],['strict','严格']]} select={academicStrictness => change({ academicStrictness })}/></Group>
        <Group label="结果格式"><Segments label="结果格式" value={value.format}
          choices={[['json','JSON'],['csv','CSV'],['yaml','YAML']]} select={format => change({ format })}/></Group>
        <small>外部目录用于选择导入文件。书内的结果会参与核对，外部文件不会自动复制。</small>
        <div className="v5-row">
          {state.profile.paths.simulator && <button onClick={() => send({ type: 'setupAction', action: 'locateSimulator' })}>显示程序位置</button>}
          {state.hasBook && <button onClick={() => send({ type: 'setupAction', action: 'importResult' })}>向当前书导入结果…</button>}
        </div>
        <Brief tools={tools} fields={['style','study']}/>
      </div>
    </details>
  </div>
}

function StudyMatrix({ tools }: { tools: SetupTools }) {
  const footnote = tools.value.citationMode === 'footnote'
  return <section className="v5-block v5-matrix" aria-label="考据核对矩阵">
    <div className="v5-spread"><strong>考据核对示例</strong><small>2 项通过 · 1 项待核</small></div>
    {[
      [(footnote ? '[^1]: ' : '') + '[@梦溪笔谈:p.318]', '底本卷次与页码', '一致'],
      ['results/canal.csv → 18.4%', '正文数值与本次结果', '无漂移'],
      ['上下游论证链 · 第 2 节', '前提修订后，结论尚未核对', '待复核 1'],
    ].map(([name, desc, status], i) => <div className="v5-matrix-line" key={i}>
      <div><code>{name}</code><small>{desc}</small></div><span className={i === 2 ? 'v5-warn' : 'v5-pass'}>{status}</span>
    </div>)}
  </section>
}

export const preferenceHeading = {
  light: ['要不要顺手留一本角色小卡片？', '写到谁就记下谁。现在也可以只留一张白纸。'],
  webnovel: ['这本书需要哪些设定？', '先选主要题材，再加上想写的元素。新书会按首选题材备好主角卡。'],
  scholar: ['配置考据规范与实验数据目录', '先选常用的引注方式。有本机实验或计算结果时，再指定位置。'],
}

export function PreferenceStep({ tools }: { tools: SetupTools }) {
  const { value, change } = tools
  const [warning, setWarning] = useState('')
  if (value.persona === 'light') return <div className="v5-stack">
    <Cards label="新书卡片" value={value.lightCardMode} select={lightCardMode => change({ lightCardMode })} items={[
      { key: 'blank', title: '直接白纸开写', body: '从第一章的第一行开始。等人物有了模样，再决定要不要建卡。', note: '不附加卡片模板' },
      { key: 'simple', title: '轻巧人设小卡片', body: '记下称呼、说话习惯和想做的事。写作时按 F12，随时翻看。', note: '一张角色小卡' },
      { key: 'memo', title: '故事备忘本', body: '再多留一页，收好还没写到的场面、人物关系和结局。', note: '角色小卡与故事提纲' },
    ]}/>
    <div className="v5-block v5-spread">
      <Group label="口味"><Segments label="创作口味" value={value.genres[0]} select={key => change({ genres: [key] })}
        choices={[['lightNovel','轻小说'],['realistic','青春日常'],['westernFantasy','奇幻冒险'],['historical','古风'],['freeform','随心写']]}/></Group>
      <TavernButton tools={tools}/>
    </div>
    <WritingExtras tools={tools}/>
  </div>
  if (value.persona === 'scholar') return <div className="v5-pair"><StudyOptions tools={tools}/><StudyMatrix tools={tools}/></div>
  const primary = genrePresets[value.genres[0]]
  const genres = (genres: GenreKey[]) => {
    if (!genres.length || genres.length > 4) { setWarning('请保留一个主选题材，最多可选四个。'); return }
    setWarning('')
    change({ genres })
  }
  return <div className="v5-stack">
    <div className="v5-pair">
      <div className="v5-stack">
        <section className="v5-block">
          <Group label="题材">
            <Chips label="作品题材" value={value.genres} choices={genreKeys.map(key => [key, genrePresets[key].short])} select={genres}/>
          </Group>
          {warning && <small role="status">{warning}</small>}
          <Voice tools={tools}/>
          <div className="v5-spread">
            <Toggle label="兼用原典与实验核对" checked={value.creativeMode === 'hybrid'}
              set={hybrid => change({ creativeMode: hybrid ? 'hybrid' : 'novel' })}/>
            <TavernButton tools={tools}/>
          </div>
        </section>
        <WritingExtras tools={tools}/>
      </div>
      <section className="v5-block v5-world">
        <div className="v5-spread"><strong>主角设定卡</strong><small>{primary.short} · 示例</small></div>
        <code>world/主角设定卡.md</code>
        <dl>{primary.stateFields.map(field => <div key={field.key}><dt>{field.label}</dt><dd>{field.sample}</dd></div>)}</dl>
      </section>
    </div>
    {value.creativeMode === 'hybrid' && <div className="v5-pair"><StudyOptions tools={tools}/><StudyMatrix tools={tools}/></div>}
  </div>
}

export function AssistantStep({ tools }: { tools: SetupTools }) {
  const { state, value, change, send } = tools
  const [open, setOpen] = useState(false)
  const light = value.persona === 'light'
  const manual = value.channel === 'offline'
  const selected = manual ? 'manual' : value.enableBookChecks && value.silentTrigger !== 'manual' ? 'guard' : 'oncall'
  const [route, setRoute] = useState<'subscription' | 'custom'>(value.channel === 'custom' ? 'custom' : 'subscription')
  const checks = silentCheckKinds.filter(key => key !== 'dataDrift' || value.creativeMode !== 'novel')
  const chooseRoute = (channel: 'subscription' | 'custom') => {
    setRoute(channel)
    change({ channel, ...(manual ? { ticketPolicy: 'askEveryTime' as const } : {}) })
  }
  const connection = manual ? '纯手写 · 不连接助手' : value.channel === 'custom' ? state.modelStatus :
    state.subscription ? (state.mock ? '模拟 Antigravity 订阅' : '检测到 Antigravity 订阅客户端') : '未检测到订阅客户端，可使用自配接口'
  return <div className="v5-stack">
    <Cards value={selected} label="助手配合方式" select={choice => {
      if (choice === 'manual') change({ channel: 'offline', enableBookChecks: false, silentTrigger: 'manual' })
      else {
        const guard = choice === 'guard'
        change({
          channel: route, enableBookChecks: guard, silentTrigger: guard ? 'pause' : 'manual',
          ...(guard && !value.silentChecks.length ? { silentChecks: ['punctuation'] } : {}),
        })
      }
    }} items={[
      { key: 'manual', title: '纯手写 · 零打扰', body: '不连接助手，也不开自动检查。保留本机字数统计和版本记录。', note: '本机写作' },
      { key: 'oncall', title: '你写你的 · 随叫随到', body: '需要时选一段文字，交给助手处理。等你有空，再回来对读候选稿。', note: '手动委托 · 逐处取舍' },
      { key: 'guard', title: '设定管家 · 停笔轻检', body: '停笔片刻，在本机检查标点和前后设定。发现疑点就留在底栏，等你查看。', note: '自动检查不外发' },
    ]}/>
    <div className="v5-block">
      <button className="v5-connection" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span><span className="v5-star" aria-hidden>✦</span>{connection}</span>
        <span>{open ? '收起设置' : '助手与检查设置'}<ChevronDown/></span>
      </button>
      {open && <div className="v5-more-options">
        <div className="v5-spread">
          <Segments label="连接方式" value={value.channel}
            choices={[['subscription','宿主订阅'],['custom','自配接口'],['offline','仅本机']]}
            select={c => c === 'offline' ? change({ channel: c, silentTrigger: 'manual', enableBookChecks: false }) : chooseRoute(c)}/>
          <small>{state.modelStatus}</small>
        </div>
        {value.channel === 'custom' && <>
          <div className="v5-row">
            {modelProviderPresets.map(p => <button className="v5-tonal" title={p.desc} key={p.id}
              onClick={() => send({ type: 'setupConfigureProvider', presetId: p.id })}>{p.label}…</button>)}
          </div>
          <small>密钥仅在宿主密码框输入，存于本机安全存储。连接配置单独保存，退出引导后仍然生效。</small>
          <div className="v5-row">
            <button className="v5-outline" onClick={() => send({ type: 'setupAction', action: 'testModel' })}>测试连接</button>
            <button onClick={() => send({ type: 'setupAction', action: 'environment' })}>读取本机环境变量</button>
            <button onClick={() => send({ type: 'setupAction', action: 'disable' })}>停用并移除密钥</button>
          </div>
        </>}
        {!manual && <>
          <Group label="后台委托">
            <Segments label="外发授权" value={value.ticketPolicy} choices={ticketPolicies.map(p => [p,ticketPolicyMeta[p].label])}
              select={ticketPolicy => change({ ticketPolicy })}/>
          </Group>
          <small>{ticketPolicyMeta[value.ticketPolicy].desc} 迁入整书另行确认。</small>
          <Group label={light ? '每次参考范围' : '每批输入预算（词元）'}>
            <Segments label="材料范围" value={String(value.tokenBudget)} choices={tokenBudgets.map((n, i) =>
              [String(n),light ? ['精简','适中','较多'][i] : String(n)])}
              select={key => change({ tokenBudget: tokenBudgets.find(n => String(n) === key) ?? 4800 })}/>
          </Group>
          <Group label="本机检查">
            <Segments label="本机检查时机" value={value.silentTrigger}
              choices={[['pause','停笔 3 秒'],['save','保存时'],['manual','手动']]}
              select={silentTrigger => change({ silentTrigger, enableBookChecks: silentTrigger !== 'manual' })}/>
          </Group>
          <Chips label="检查项目" choices={checks.map(c => [c,silentCheckMeta[c].label])}
            value={value.silentChecks} select={silentChecks => change({ silentChecks })}/>
        </>}
        <Toggle label="底栏显示待办数量" checked={value.notifyBadge} set={notifyBadge => change({ notifyBadge })}/>
        {state.hasBook && <div className="v5-row">
          <button className="v5-outline" onClick={() => send({ type: 'setupAction', action: 'tickets' })}>本书后台工单</button>
          {!!state.pendingTicketCount && <small>待确认 {state.pendingTicketCount} 项</small>}
          <button onClick={() => send({ type: 'setupAction', action: 'card' })}>为当前书新建卡片…</button>
          <button onClick={() => send({ type: 'setupAction', action: 'importTavern' })}>向当前书导入酒馆卡…</button>
        </div>}
      </div>}
    </div>
  </div>
}
