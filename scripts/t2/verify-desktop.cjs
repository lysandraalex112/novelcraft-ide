// Launched by verify-desktop.ps1 against one temporary workbench, never a personal window.
const { chromium } = require(process.env.NC_PLAYWRIGHT || 'playwright')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const { NC_HOST: host, NC_TRIAL: trial, NC_OUT: out } = process.env
const step = process.argv[2]
assert(['vs','ag'].includes(host) && /^nc-writing-[a-f0-9]{32}$/.test(trial))
const study = host === 'ag'
const base = path.join(os.tmpdir(), trial, host)
const account = path.join(base, 'profile')
const profile = path.join(account, 'User', 'globalStorage', 'novelcraft.novelcraft', 'author-profile.json')
const shelf = path.join(base, '书柜')
const title = study ? '江行考 初编' : '潮声 独白'
const book = path.join(shelf, title)
const chapter = path.join(book, 'chapters', study ? 'sec-01' : 'vol-01', 'ch-001.md')
const local = '江边灯火...照着渡口。'
const sentence = '河灯照海。'
const text = () => fs.readFileSync(chapter,'utf8')
const sha = value => createHash('sha256').update(value).digest('hex')
const git = (...args) => execFileSync('git',args,{cwd:book, encoding:'utf8', windowsHide:true, stdio:'pipe'}).trim()
const records = path.join(book,'.novel','tasks','records')
function tasks() {
  if (!fs.existsSync(records)) return []
  return fs.readdirSync(records).map(d=>path.join(records,d,'meta.json')).filter(f=>fs.existsSync(f))
    .map(f=>JSON.parse(fs.readFileSync(f,'utf8')))
}
const task = (kind, status) => tasks().find(t=>t.background===kind && t.status===status)
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms))
async function until(check, label, ms=9000) {
  const end = Date.now()+ms
  do {
    if (await check()) return
    await wait(130)
  } while (Date.now()<end)
  throw Error('等待超时 · '+label)
}

const report = path.join(out,host+'-checks.json')
const checks = fs.existsSync(report) ? JSON.parse(fs.readFileSync(report,'utf8')) : {}
function mark(name, value=true) {
  checks[name] = value
  fs.writeFileSync(report,JSON.stringify(checks,null,2)+'\n')
  console.log(host, name, value)
}

const oldRaw = '\uFEFF---\r\n# 作者保留的题下注\r\ntitle: "江流不语"   # 旧题\r\nid: ch-001\r\n' +
  'status: drafting\r\norder: 1\r\ncustom: [甲, 乙]\r\n---\r\n\r\n' +
  '引文 [@old#17]，行速 $v=3.2\\,\\mathrm{m/s}$。\r\n\r\n\r\n' +
  '暗注 <!-- @note: 校样勿发 --> 仍留原位。\r\n\r\n保留  双空格与符号 \\*。\r\n\r\n江岸稍明。\r\n'
const legacy = JSON.stringify({
  schema:1, revision:'a'.repeat(32),
  defaults:{ layout:'focus', foldPanels:true,
    paper:{ theme:'xuan',font:'kai',size:20,line:2,numbers:false,indent:true,trayDock:'bottom' },
    template:'novel', brief:{ style:'克制',world:'江城',role:'',study:'' }, channel:'subscription',format:'json' },
  paths:{shelf:'',simulator:'',exchange:''}
},null,2)+'\n'
async function run() {
  if (step==='seed') {
    assert.equal(fs.readdirSync(shelf).length,0)
    assert(!fs.existsSync(profile))
    fs.mkdirSync(path.dirname(profile),{recursive:true})
    fs.writeFileSync(profile,legacy,{flag:'wx'})
    // An explicit global policy may already exist before the extension
    // reads the old author profile, e.g. after an IDE settings migration.
    const settings=path.join(account,'User','settings.json')
    const cfg=JSON.parse(fs.readFileSync(settings,'utf8'))
    fs.writeFileSync(settings,JSON.stringify({...cfg,'novelcraft.backgroundTicketPolicy':'localOnly'}))
    fs.mkdirSync(path.dirname(chapter),{recursive:true})
    fs.writeFileSync(path.join(book,'book.yaml'),'title: '+title+'\nkind: novel\n',{flag:'wx'})
    fs.writeFileSync(chapter,oldRaw,{flag:'wx'})
    fs.mkdirSync(path.join(book,'.vscode'))
    fs.writeFileSync(path.join(book,'.vscode','settings.json'),JSON.stringify({
      'novelcraft.fontSize':26, 'novelcraft.backgroundTicketPolicy':'sessionQuiet',
      'novelcraft.defaultBookshelfPath':book,
    }),{flag:'wx'})
    return
  }
  const browser = await chromium.connectOverCDP('http://127.0.0.1:'+process.env.NC_PORT,{timeout:7500})
  const pages = browser.contexts()[0].pages().filter(p=>p.url().includes('workbench'))
  assert.equal(pages.length,1)
  const page = pages[0]
  page.setDefaultTimeout(9000)
  const press = key => page.keyboard.press(key)
  const button = (f,name) => f.getByRole('button',{name,exact:true})
  const click = async (f,name) => button(f,name).click()
  const quick = page.locator('.quick-input-widget:visible').first()
  const dialog = page.locator('.monaco-dialog-box:visible').first()
  const box = quick.locator('input:visible').first()
  const rows = quick.locator('.monaco-list-row:visible')
  async function shot(name,f,selector) {
    await page.mouse.move(2,2)
    await wait(250)
    await f.locator(selector).first().screenshot({
      path:path.join(out,host+'-'+name+'.png'),scale:'css',animations:'disabled',
    })
  }
  async function frame(selector) {
    let match
    await until(async () => {
      for (const f of page.frames()) {
        if (await f.locator(selector).first().isVisible().catch(()=>false)) { match=f; return true }
      }
    },selector,22000)
    return match
  }
  const choose = async name => {
    await rows.filter({hasText:name}).first().click()
    await wait(530)
  }
  const command = async name => {
    assert(!await quick.isVisible())
    await press('F1')
    await box.fill('>'+name)
    await wait(400)
    await choose(name)
  }
  const input = async str => {
    await box.fill(str)
    await wait(380)
    await press('Enter')
    await wait(680)
  }
  // The native simple picker opens before it inserts its default directory.
  // Wait for that asynchronous value, then verify the exact path before Enter.
  const pickPath = async target => {
    await box.waitFor()
    await until(async()=>Boolean(await box.inputValue()),'目录选择器初始化')
    for (let attempt=0;attempt<3;attempt++) {
      await box.fill(target)
      await wait(640)
      const current=await box.inputValue()
      if (!path.isAbsolute(current) || path.relative(current,target)!=='') continue
      await press('Enter')
      await until(async()=>!await quick.isVisible(),'选择器关闭')
      return
    }
    throw Error('选择路径与指定的测试目录不一致')
  }
  async function editAssistant(settings, custom = false) {
    await click(settings,'修改偏好')
    await settings.getByLabel('切换设置页').selectOption('4')
    await settings.locator('.v5-connection').click()
    if (custom) await click(settings,'自配接口')
  }
  async function closeGuide(settings) {
    // Antigravity may dispose the entire webview before Playwright can
    // acknowledge its click. Verify the observable close in the workbench.
    const setupTab = page.locator('.tab').filter({hasText:'写作设置与引导'})
    await setupTab.first().waitFor()
    await Promise.race([
      click(settings,'取消').catch(async e => {
        if (!settings.isDetached()) throw e
      }),
      setupTab.first().waitFor({state:'detached'}),
    ])
    await until(async()=>!await setupTab.count() && settings.isDetached(),'关闭引导')
  }
  const confirm = async name => {await click(dialog,name);await wait(540)}
  const save = async () => {await wait(670);await press('Control+s');await wait(800)}
  const dirty = () => page.locator('.tab.dirty').count()
  const close = async () => {
    assert.equal(await dirty(),0)
    assert(!await dialog.isVisible())
    await press('Control+Shift+w').catch(()=>{})
    await wait(310)
  }
  if (step==='close') return close()
  await page.setViewportSize({width:1560,height:978})
  await wait(620)
  if (step==='evidence') return require('../a1/desktop.cjs')({
    page,host,book,chapter,profile,sha,mark,until,wait,dialog,press,click,button,command,confirm,
    frame,shot,choose,save,dirty,study,tasks,
  })
  if (step==='migrate'||step==='imported') return require('./verify-migration.cjs')({
    page, step, host, base, book, profile, shelf, title, oldRaw, sha, mark, checks, until, wait, quick, dialog, box, press,
    click, button, command, input, pickPath, confirm, frame, shot, choose,
  })
  if (step==='compatibility') {
    if (study && await button(page,'Get Started').isVisible()) { await click(page,'Get Started'); await wait(1400) }
    const editor=await frame('.ProseMirror')
    const pm=editor.locator('.ProseMirror').first()
    const current=()=>JSON.parse(fs.readFileSync(profile,'utf8'))
    const paper=()=>editor.locator('.shell').first().evaluate(el=>[el.dataset.theme,el.style.getPropertyValue('--size')])
    assert.deepEqual(await paper(),['xuan','20px'])
    assert.equal(text(),oldRaw)
    assert.equal(fs.readFileSync(profile,'utf8'),legacy)
    assert.equal(await editor.locator('.author-setup-modal').count(),0)
    await pm.locator('p').last().click()
    await press('Control+End')
    const addition='再添一笔。'
    await page.keyboard.insertText(addition)
    await save()
    const expected=oldRaw.replace('江岸稍明。','江岸稍明。'+addition)
    assert.equal(text(),expected)
    await press('Control+z')
    await save()
    assert.equal(text(),oldRaw)
    assert.equal(fs.readFileSync(profile,'utf8'),legacy)
    mark('sync',{bom:true,crlf:true,yamlComments:true,blankLines:true,formula:true,privateNote:true,
      before:sha(oldRaw),after:sha(expected),afterUndo:sha(text())})
    const settings=path.join(account,'User','settings.json')
    const config=JSON.parse(fs.readFileSync(settings,'utf8'))
    assert.equal(config['novelcraft.backgroundTicketPolicy'],'localOnly')
    fs.writeFileSync(settings,JSON.stringify({ ...config,'novelcraft.fontSize':21,
      'novelcraft.silentCheckTrigger':'manual','novelcraft.chapterTokenBudget':8000,
      'novelcraft.paperTheme':'ink'}))
    await until(()=>current().defaults.paper.size===21,'原生用户设置回读')
    await until(async()=>JSON.stringify(await paper())===JSON.stringify(['ink','21px']),'编辑器同步排印')
    const migrated=current()
    assert.equal(migrated.defaults.silentTrigger,'manual')
    assert.equal(migrated.defaults.tokenBudget,8000)
    assert.equal(migrated.defaults.syncPaperWithIde,false)
    assert.equal(migrated.defaults.ticketPolicy,'localOnly')
    assert.equal(migrated.defaults.brief.world,'江城')
    assert.equal(migrated.paths.shelf,'')
    assert.equal(text(),oldRaw)
    assert.equal(tasks().length,0)
    await command('写作设置与引导')
    const setup=await frame('.author-setup-modal')
    assert.equal(await setup.locator('button:disabled,.setup-step-btn').count(),0)
    await editAssistant(setup)
    assert.equal(await button(setup,'手动').getAttribute('aria-pressed'),'true')
    assert.equal(await button(setup,'仅本机巡检不外发').getAttribute('aria-pressed'),'true')
    await shot('upgrade',setup,'.author-setup-modal')
    await click(setup,'取消').catch(e=>{if(!setup.isDetached())throw e})
    await until(()=>setup.isDetached(),'取消设置')
    assert.deepEqual(current(),migrated)
    const reset=JSON.parse(fs.readFileSync(settings,'utf8'))
    delete reset['novelcraft.backgroundTicketPolicy']
    fs.writeFileSync(settings,JSON.stringify(reset))
    await until(()=>current().defaults.ticketPolicy==='askEveryTime','单独重置回逐次确认')
    assert.equal(current().defaults.paper.size,21)
    assert.equal(current().defaults.tokenBudget,8000)

    // A lock held by a different writer must not defer a restrictive IDE
    // setting. Keep both the lock and the on-disk profile byte-for-byte.
    const beforeLock=fs.readFileSync(profile,'utf8')
    const lock=profile+'.lock'
    const owner=randomUUID()
    fs.writeFileSync(lock,owner,{flag:'wx'})
    const restricted={...reset,'novelcraft.backgroundTicketPolicy':'localOnly','novelcraft.fontSize':22}
    try {
      fs.writeFileSync(settings,JSON.stringify(restricted))
      const live=await frame('.ProseMirror')
      const surface=live.locator('.shell').first()
      await until(async()=>await surface.evaluate(el=>el.style.getPropertyValue('--size'))==='22px','锁定时用户设置仍然生效')
      await live.locator('.ProseMirror p').last().click()
      if(await live.locator('.shell.zen').count()) await press('Escape')
      await press('Control+End')
      await press('Shift+Home')
      await wait(310)
      await command('新建改稿任务')
      await live.getByText(/已选择仅本机巡检，后台不会外发/).waitFor()
      assert.equal(await live.locator('.assistant-background').count(),0)
      assert.equal(fs.readFileSync(profile,'utf8'),beforeLock)
    } finally {
      assert.equal(fs.readFileSync(lock,'utf8'),owner)
      fs.unlinkSync(lock)
    }
    fs.writeFileSync(settings,JSON.stringify({...restricted,'novelcraft.fontSize':23}))
    await until(()=>current().defaults.paper.size===23,'下一次编辑同步已生效的本机设置')
    assert.equal(current().defaults.ticketPolicy,'localOnly')
    const other=current()
    other.revision='b'.repeat(32)
    other.defaults.brief.world='另一窗口保留的江城'
    other.defaults.ticketPolicy='sessionQuiet' // stale in this file, overridden at user level
    fs.writeFileSync(profile,JSON.stringify(other))
    fs.writeFileSync(settings,JSON.stringify({...restricted,'novelcraft.fontSize':24}))
    await until(()=>current().defaults.paper.size===24,'合并另一窗口的新版本')
    assert.equal(current().defaults.brief.world,other.defaults.brief.world)
    assert.equal(current().defaults.ticketPolicy,'localOnly')
    assert.equal(text(),oldRaw)
    assert.equal(tasks().length,0)
    mark('upgrade',{readOnlyUntilEdit:true,legacy25:true,workspaceIgnored:true,
      existingLocalOnlyKept:true,explicitReset:true,lockedPolicyEnforced:true,foreignRevisionKept:true,
      globalSettingsLive:true,noTasks:true,unchanged:true,settingsReopened:true})
    return
  }
  if (step==='create') {
    assert(!fs.existsSync(profile) && fs.readdirSync(shelf).length===0)
    if (study && await button(page,'Get Started').isVisible()) { await click(page,'Get Started'); await wait(1400) }
    const f=await frame('.author-setup-modal')
    const modal=f.locator('.author-setup-modal')
    const tab = name=>click(modal,name)
    const next = ()=>modal.locator('.setup-primary').click()
    const snap=async (n,name)=>{
      await wait(340)
      assert.equal(await modal.getAttribute('data-step'),String(n))
      assert.equal(await modal.locator('.setup-step-btn,button[disabled]').count(),0)
      if(n>0)assert.equal(await modal.getByRole('progressbar').getAttribute('aria-valuenow'),String(n))
      const scroll=modal.locator('.setup-scroll')
      const dimensions = await scroll.evaluate(el=>{
        el.scrollTop=0
        return [el.clientHeight,el.scrollHeight,el.scrollWidth-el.clientWidth]
      })
      assert(dimensions[2]<=1,'引导不应横向溢出')
      const stem='step'+n+'-'+name
      await shot(stem,f,'.author-setup-modal')
      if(n===0)await page.screenshot({path:path.join(out,host+'-first-run.png'),scale:'css',animations:'disabled'})
      if(dimensions[1]-dimensions[0]>2){
        let part=1
        for(let y=dimensions[0]-40;y<dimensions[1]-40;y+=dimensions[0]-40) {
          await scroll.evaluate((el,next)=>{el.scrollTop=next},y)
          await shot(stem+'-'+(++part),f,'.author-setup-modal')
          if(y+dimensions[0]>=dimensions[1])break
        }
        await scroll.evaluate(el=>{el.scrollTop=0})
      }
      mark('step'+n,{visible:dimensions[0],content:dimensions[1],overflowX:dimensions[2]})
    }
    await until(async()=>!await page.locator('.part.sidebar:visible,.part.auxiliarybar:visible,.part.panel:visible').count(),'引导收起两栏')
    await snap(0,'welcome')
    await tab('开始配置')
    assert.equal(await modal.locator('[data-choice=light]').getAttribute('aria-pressed'),'true')
    assert.equal(await modal.getByRole('button',{name:/完成并|保存并/}).count(),0)
    mark('firstRun',{compact:true,panelsHidden:true,progressOnly:true})
    await snap(1,'persona')
    await modal.locator('[data-choice='+(study?'scholar':'webnovel')+']').click()
    await press('Control+b')
    const side=page.locator('.part.sidebar:visible')
    await side.waitFor()
    await wait(650)
    assert(await side.isVisible())
    await press('Control+b')
    await side.waitFor({state:'hidden'})
    mark('manualSidebarKept')
    await next()
    await tab(study?'Antigravity 深色':'宣纸暖白')
    const size = modal.locator('.v5-counter output')
    await tab((await size.innerText())==='18px'?'增大字号':'减小字号')
    assert.equal(await size.innerText(),'19px')
    await snap(2,'typography')
    const paper=modal.getByRole('textbox',{name:'试写稿纸'})
    await paper.fill('试写区的文字不会进入书稿。')
    await tab('全部宿主主题与独立纸色')
    const installed = await modal.locator('[data-host-theme]').count()
    assert(installed>0)
    await tab('全部宿主主题与独立纸色')
    await modal.locator('summary').filter({hasText:'排版与窗口布局'}).click()
    if(!study) await tab('专注')
    assert((await paper.innerText()).includes('不会进入书稿'))
    mark('paperPreview',{installed,scratch:true})
    await next()
    await snap(3,'preferences')
    if(study) {
      await tab('脚注 [^1]')
      assert((await modal.locator('.v5-matrix').innerText()).includes('待复核 1'))
      await modal.locator('summary').filter({hasText:'学科、核对'}).click()
      await tab('严格')
      assert.equal(await button(modal,'理工实验与数值仿真').getAttribute('aria-pressed'),'true')
    } else {
      assert((await modal.locator('.v5-world').innerText()).includes('境界'))
      await modal.locator('summary').filter({hasText:'叙事视角'}).click()
      await tab('关闭')
      assert.equal(await button(modal,'关闭').getAttribute('aria-pressed'),'true')
    }
    await modal.locator('summary').filter({hasText:'补充自己的偏好'}).click()
    const fill = (name,s)=>modal.getByLabel(name,{exact:true}).fill(s)
    await fill('行文习惯',study?'量值附单位，异文注明版本。':'短句为主，少作解释。')
    if (study) await fill('引注约定','对读旧志和实测，核对候潮年代。')
    else {
      await fill('世界设定','沿海城邦以潮汐计时。')
      await fill('人物口吻','只说人物已经知道的事。')
    }
    await shot('brief',f,'.author-setup-modal')
    await next()
    await modal.locator('[data-choice=guard]').click()
    await snap(4,'assistant')
    await modal.locator('.v5-connection').click()
    await tab('会话内静默入队')
    await tab(study?'停笔 3 秒':'保存时')
    await tab(study?'8000':'2400')
    await next()
    if(!study) {
      await fill('新书名',title)
      await modal.getByRole('switch',{name:'将选填偏好写入新书'}).click()
    }
    await snap(5,'shelf')
    await next()
    await modal.locator('.v5-notice').filter({hasText:'先为书柜'}).waitFor()
    assert(!fs.existsSync(profile))
    await modal.locator('[data-browse=shelf]').click()
    await pickPath(shelf+path.sep)
    await until(async()=>path.relative(await modal.locator('[data-field=shelf] output').innerText(),shelf)==='', '书柜选择')
    if(!study){
      const existing=path.join(shelf,'已存旧书')
      fs.writeFileSync(existing,'勿改原物',{flag:'wx'})
      await fill('新书名','已存旧书')
      await tab('完成并创建新书')
      await modal.getByText(/已有同名文件或目录/).first().waitFor()
      assert(!fs.existsSync(profile))
      assert.equal(fs.readFileSync(existing,'utf8'),'勿改原物')
      assert.equal(await modal.getByLabel('新书名').inputValue(),'已存旧书')
      await fill('新书名',title)
      mark('collision',{unchanged:true,noSavedProfile:true,retry:true})
      await tab('完成并创建新书')
      await until(()=>fs.existsSync(chapter),'完成直接建书',18000)
      return
    }
    await tab('完成并进入书架')
    await rows.first().waitFor()
    const p=JSON.parse(fs.readFileSync(profile,'utf8'))
    assert.equal(p.defaults.template,study?'academic':'novel')
    assert.equal(path.relative(p.paths.shelf,shelf),'')
    assert((await rows.first().innerText()).includes('新建书稿'))
    await choose('新建书稿或学术考据项目')
    const template = study?'学术原典':'长篇小说'
    assert((await rows.first().innerText()).includes(template))
    await choose(template)
    await input(title)
    await choose('在书柜中新建')
    const message = await dialog.innerText()
    assert(message.includes(title))
    assert.equal(message.includes('世界观'),!study)
    assert.equal(message.includes('研究问题'),study)
    assert.equal(fs.readdirSync(shelf).length,0)
    await shot('book-confirm',page,'.monaco-dialog-box:visible')
    mark('setup',{layout:p.defaults.layout,template:p.defaults.template,size:p.defaults.paper.size,preConfirmEmpty:true})
    await confirm('写入新书')
    return
  }
  if(step==='secrets' || step==='connection' || step==='probe' || step==='loopback') {
    await page.locator('.tab').filter({hasText:'ch-001.md'}).first().click()
    await wait(670)
  }
  const f=await frame('.ProseMirror')
  const pm=f.locator('.ProseMirror').first()
  async function checkPaper() {
    const paper=await f.locator('.shell').first().evaluate(el=>({
      theme:el.dataset.theme,size:el.style.getPropertyValue('--size'),mode:el.dataset.markMode,
    }))
    assert.equal(paper.theme,study?'antigravity':'xuan')
    assert.equal(paper.size,'19px')
    assert(!await f.locator('.author-setup-modal').count())
    return paper
  }
  async function leaveZen() {
    await pm.locator('p').last().click()
    if (await f.locator('.shell.zen').count()) await press('Escape')
    await wait(450)
  }
  async function review(label) {
    await command('本书后台工单')
    await rows.filter({hasText:'待审阅'}).first().waitFor()
    await shot(label+'-inbox',page,'.quick-input-widget:visible')
    await choose('待审阅')
    await choose('回到原章核对')
    const editor=await frame('.assistant-pane')
    await button(editor,'核对候选稿').first().click()
    await editor.getByRole('button',{name:/应用到「/}).waitFor()
    await shot(label,editor,'.shell')
    return editor
  }
  if (step==='local') {
    const paper=await checkPaper()
    assert.equal(paper.mode,study?'research':'immerse')
    const prefs=JSON.parse(fs.readFileSync(profile,'utf8'))
    assert.equal(prefs.defaults.layout,study?'research':'focus')
    assert.equal(prefs.defaults.ticketPolicy,'sessionQuiet')
    assert.equal(prefs.defaults.silentTrigger,study?'pause':'save')
    assert.equal(prefs.defaults.tokenBudget,study?8000:2400)
    assert.equal(prefs.defaults.syncPaperWithIde,false)
    assert.equal(path.relative(prefs.paths.shelf,shelf),'')
    const config=fs.readFileSync(path.join(account,'User','settings.json'),'utf8')
    assert(config.includes('novelcraft.backgroundTicketPolicy') && config.includes('sessionQuiet'))
    assert(config.includes('novelcraft.fontSize') && !config.includes(prefs.defaults.brief.style))
    mark('profile',{direct:!study,trigger:prefs.defaults.silentTrigger,budget:prefs.defaults.tokenBudget,policy:prefs.defaults.ticketPolicy})
    const initial=text()
    assert(initial.includes('---'))
    assert.equal(fs.existsSync(path.join(book,'entities/concepts/世界观.md')),!study)
    assert.equal(fs.existsSync(path.join(book,'sources/研究问题.md')),study)
    const style=fs.readFileSync(path.join(book,'book/style_guide.md'),'utf8')
    assert(style.includes(study?'量值附单位':'短句为主'))
    if(study){
      assert(style.includes('量纲与来源'))
      assert(fs.existsSync(path.join(book,'sources/实验条件与仿真假设.md')))
    }else {
      assert(fs.readFileSync(path.join(book,'world/主角设定卡.md'),'utf8').includes('本命法宝:'))
      assert(fs.readFileSync(path.join(book,'.novel/lexicon/ai_cliches.txt'),'utf8').includes('仅使用自定义词库'))
    }
    assert.equal(git('branch','--show-current'),'main')
    assert.equal(git('status','--porcelain'),'')
    mark('initial',{paper,commit:git('rev-parse','--short','HEAD'),clean:true})
    if(!study)await until(async()=>!await page.locator('.part.sidebar:visible,.part.auxiliarybar:visible,.part.panel:visible').count(),'专注收起栏')
    await shot('created',f,'.shell')
    await leaveZen()
    await command('本书后台工单')
    await rows.filter({hasText:'停止本机校对'}).first().waitFor()
    mark('guardEnabled',true)
    await press('Escape')
    await pm.locator('p').last().click()
    await press('Control+End')
    if(study) await press('Enter')
    await page.keyboard.insertText(local)
    await save()
    const before=text()
    assert.equal(before.replace(local,'').trimEnd(),initial.trimEnd())
    assert(before.includes(local))
    await until(()=>task('local','pending_review'),'本机校对')
    assert.equal(text(),before)
    assert.equal(tasks().length,1)
    assert.equal(await f.locator('.assistant-pane:visible').count(),0)
    assert(!git('status','--porcelain').includes('.novel'))
    const editor=await review('proof')
    await editor.getByRole('button',{name:/应用到「/}).click()
    await until(async()=>await dirty()===1,'应用到编辑器')
    assert.equal(text(),before)
    await save()
    assert.equal(text(),before.replace('...','……'))
    await click(editor,'撤销本次应用')
    await until(async()=>await dirty()===1,'撤销到编辑器')
    await save()
    assert(task('local','completed'))
    assert.equal(text(),before)
    await click(editor,'返回写作')
    mark('proof',{before:sha(before),afterUndo:sha(text()),dirtyBeforeSave:true,taskGitExcluded:true})
    await pm.locator('p').last().click()
    await press('Control+End')
    await press('Enter')
    await page.keyboard.insertText('暮潮过桥，水面浮起几点渔火。'.repeat(72))
    await press('Enter')
    await page.keyboard.insertText(sentence)
    await save()
    assert(text().includes(sentence))
    const canvasWidths=[]
    const geometry=async()=>{
      canvasWidths.push(await pm.evaluate(el=>el.closest('.scroller').getBoundingClientRect().width))
      const metrics=await pm.evaluate(el=>{
        const p=el.querySelector('p:last-child').getBoundingClientRect()
        const sc=el.closest('.scroller')
        const row=getSelection().getRangeAt(0).getBoundingClientRect()
        const box=sc.getBoundingClientRect()
        if(!el.contains(document.activeElement)||row.top<box.top||row.bottom>box.bottom){
          return { active:el.contains(document.activeElement), windowFocus:document.hasFocus(),
            width:box.width, height:box.height, top:row.top-box.top, bottom:row.bottom-box.top }
        }
        // Antigravity can retain a narrower workbench sidebar after a resize.
        // Compare the paper against its actual viewport, not the desktop.
        return [p.left+p.width/2-box.left-box.width/2,p.width,p.top-box.top+sc.scrollTop,sc.scrollWidth-sc.clientWidth,row.top-box.top]
      })
      if(!Array.isArray(metrics)){
        mark('caretOutside',metrics)
        throw Error('光标移出正文')
      }
      return metrics
    }
    const start=await geometry()
    const rowYs=[start[4]]
    const widths=[1560,1120,850,1560,1120,850,1560,1120,850,1560]
    for (const width of widths.slice(1)) {
      await page.setViewportSize({width,height:978})
      await wait(530)
      const pos=await geometry()
      assert(pos[3]<=1)
      rowYs.push(pos[4])
    }
    const restored=await geometry()
    // A split view in Antigravity can keep its sidebar slightly smaller after
    // narrowing the window. Verify centering and caret at the original outer
    // width, then compare *all* measurements at the original inner width.
    assert(Math.abs(start[0])<=1 && Math.abs(restored[0])<=1 && restored[3]<=1)
    assert(rowYs.every(y=>Math.abs(y-start[4])<=1))
    const delta = canvasWidths.at(-1)-canvasWidths[0]
    let matched = restored
    if(Math.abs(delta)>1){
      assert(Math.abs(delta)<48,'宿主分栏宽度变化超出预期')
      assert(Math.abs(restored[1]-start[1]-delta)<=1,'正文两侧留白改变')
      await page.setViewportSize({width:1560-Math.round(delta),height:978})
      await wait(650)
      matched=await geometry()
    }
    mark('reflow',{widths,canvasWidths,start,restored,matched,rows:rowYs,noHorizontalOverflow:true})
    assert(Math.abs(canvasWidths.at(-1)-canvasWidths[0])<=1)
    assert(matched.every((v,i)=>Math.abs(v-start[i])<=1))
    await pm.evaluate(el=>{el.closest('.scroller').scrollTop=0})
    await wait(300)
    for(const width of [1120,1560]) {
      await page.setViewportSize({width,height:978})
      await wait(480)
      assert.equal(await pm.evaluate(el=>el.closest('.scroller').scrollTop),0)
    }
    mark('readingPositionKept')
    mark('syntheticChapter',sha(text()))
    return
  }

  if (step==='subscription') {
    assert.equal(process.env.NC_SEND_SYNTHETIC,'yes')
    assert.equal(sha(text()),checks.syntheticChapter)
    assert(!tasks().some(t=>t.background==='subscription'))
    await leaveZen()
    await press('Control+End')
    await press('Shift+Home')
    await wait(340)
    assert.equal(await pm.evaluate(()=>window.getSelection()?.toString()),sentence)
    await command('新建改稿任务')
    const instruction='只把“海”改为“水”，保留其他文字和标点。'
    await f.getByLabel('改稿或考据要求',{exact:true}).fill(instruction)
    await f.locator('.assistant-background summary').click()
    await f.getByRole('button',{name:/随附资料（已选/}).first().click()
    for (const box of await f.locator('.context-check-row input:checked').all()) await box.uncheck()
    await click(f,'收起随附资料')
    const preview=await f.getByLabel('后台处理发送预览').inputValue()
    const only = ['改稿要求',instruction,'待改原文',sentence,'只读材料','## 当前章节定位',
      '章节：'+(study?'导论':'开篇')+'（ch-001）','当前剧情线：主线']
    assert.deepEqual(preview.split(/\r?\n/).filter(Boolean),only)
    assert.equal(await dirty(),0)
    const send = button(f,'交给订阅助手后台处理…')
    await send.scrollIntoViewIfNeeded()
    await shot('background',f,'.shell')
    await send.click()
    assert((await dialog.innerText()).includes(preview.trim()))
    assert((await dialog.innerText()).includes('Antigravity 订阅助手'))
    await shot('consent',page,'.monaco-dialog-box:visible')
    await confirm('发送一次')
    await until(()=>tasks().some(t=>t.background==='subscription'),'排入后台')
    assert.equal(await dirty(),0)
    assert(task('subscription','submitted'))
    await press('Control+w')
    await until(async()=>!await page.locator('.tab').filter({hasText:'ch-001.md'}).count(),'关章')
    mark('closedDuringDispatch',!!task('subscription','submitted'))
    await until(()=>!task('subscription','submitted'),'订阅收件',98000)
    const receipt=task('subscription','pending_review')
    assert(receipt && receipt.resultParagraphs.at(-1)==='河灯照水。')
    assert.equal(receipt.receiptSource,'background')
    assert.equal(sha(text()),checks.syntheticChapter)
    assert.equal(tasks().filter(t=>t.background==='subscription').length,1)
    const editor=await review('subscription')
    assert((await editor.locator('.shell').innerText()).includes('河灯照水。'))
    await click(editor,'返回写作')
    mark('subscription',{actual:true,sameChapter:true,previewSha256:sha(preview),usage:receipt.resultNote})
    return
  }
  if(step==='connection' || step==='probe' || step==='loopback') {
    assert(checks.syntheticPassword?.removed && checks.syntheticChapter===sha(text()))
    const fixture=process.env.NC_HTTPS
    assert(path.dirname(fixture)===os.tmpdir() && /^nc-https-[a-zA-Z0-9]{6}$/.test(path.basename(fixture)))
    const url=fs.readFileSync(path.join(fixture,'url.txt'),'utf8')
    assert(/^https:\/\/127\.0\.0\.1:\d+\/fixture\/chat\/completions$/.test(url))
    const model='smoke-'+host
    const log=path.join(fixture,'observations.json')
    const records=()=>fs.existsSync(log)?JSON.parse(fs.readFileSync(log,'utf8')).filter(x=>x.model===model):[]
    const start=records().length
    if (step==='connection') {
      await command('配置自配兼容模型接口')
      for (const [i,value] of [url,model,'placeholder-'+model].entries()){
        assert((await quick.locator('.quick-input-title').innerText()).includes('('+(i+1)+'/3)'))
        assert.equal((await box.getAttribute('type'))==='password',i===2)
        await input(value)
      }
      await wait(710)
      await command('配置自配兼容模型接口')
      assert.equal(await box.inputValue(),url)
      await press('Enter')
      await wait(610)
      assert.equal(await box.inputValue(),model)
      await press('Escape')
      await wait(500)
      assert.equal(records().length,start)
      mark('connection',{prefill:true,noRequest:true})
      return
    }
    assert(checks.connection?.prefill)
    if(step==='probe'){
      await command('写作设置与引导')
      const settings=await frame('.author-setup-modal')
      await editAssistant(settings,true)
      await click(settings,'测试连接')
      const message=await dialog.innerText()
      assert(message.includes('请只回复：就绪') && message.includes(new URL(url).host))
      assert(!message.includes('placeholder'))
      await press('Escape')
      await settings.locator('.v5-notice').filter({hasText:'测试已取消'}).waitFor()
      assert.equal(records().length,start)
      await click(settings,'测试连接')
      await confirm('发送一次')
      await settings.locator('.v5-notice').filter({hasText:'连接成功'}).waitFor()
      assert.equal(records().length,start+1)
      assert.equal(records().at(-1).previewSha256,sha('请只回复：就绪'))
      await closeGuide(settings)
      assert.equal(sha(text()),checks.syntheticChapter)
      mark('connectionProbe',{fixedTextOnly:true,cancelNoRequest:true,success:true})
      return
    }
    // No second entry of endpoint, model or secret after the complete restart.
    await leaveZen()
    const select = async instruction => {
      await pm.locator('p').last().click()
      await press('Control+End')
      await press('Shift+Home')
      await wait(310)
      await command('新建改稿任务')
      await f.getByLabel('改稿或考据要求',{exact:true}).fill(instruction)
      const details=f.locator('.assistant-background')
      if(await details.getAttribute('open')===null) await details.locator('summary').click()
      await click(f,'自配接口')
      if(!await f.locator('.context-check-row').count()) {
        await f.getByRole('button',{name:/随附资料（已选/}).first().click()
      }
      for(const item of await f.locator('.context-check-row input:checked').all()) await item.uncheck()
      await click(f,'收起随附资料')
      const preview=await f.getByLabel('后台处理发送预览').inputValue()
      assert(preview.includes(sentence) && !/写作与体例准则|江边灯|核心概念|研究问题/.test(preview))
      return preview
    }
    const openConsent=async preview=>{
      await click(f,'交给自配接口后台处理…')
      const message=await dialog.innerText()
      assert(message.includes(new URL(url).host) && message.includes(model) && message.includes(preview.trim()))
      assert(!message.includes('placeholder'))
    }
    const before=tasks().length
    const preview=await select('只将“海”改为“岸”，其余字句不变。')
    await openConsent(preview)
    await press('Escape')
    await wait(760)
    assert.equal(tasks().length,before)
    assert.equal(records().length,start)
    await openConsent(preview)
    await shot('fixture-confirm',page,'.monaco-dialog-box:visible')
    await confirm('开启本会话静默入队')
    await until(()=>records().length===start+1,'本机测试服务收件')
    assert.equal(records().at(-1).previewSha256,sha(preview))
    assert(task('custom','submitted'))
    await pm.locator('p').last().click()
    await press('Control+End')
    await press('ArrowUp')
    await press('End')
    await page.keyboard.insertText('手写续句。')
    await press('Shift+ArrowLeft')
    await press('Shift+ArrowLeft')
    await wait(340)
    const capture=()=>pm.evaluate(e=>{
      const sel=getSelection(),r=sel.getRangeAt(0).getBoundingClientRect()
      return [e.contains(document.activeElement),sel.anchorOffset,sel.focusOffset,sel.toString(),
        e.closest('.scroller').scrollTop,r.left,r.top,e.innerText.includes('手写续句。')]
    })
    const focus=await capture()
    assert(focus[0] && focus[1]>focus[2] && focus[3]==='句。' && focus[4]>0 && focus[7])
    assert(task('custom','submitted'))
    await until(()=>task('custom','pending_review'),'自配回执')
    await wait(360)
    assert.deepEqual(await capture(),focus)
    await shot('receipt-selection',f,'.shell')
    mark('receipt',{focus,dirty:await dirty(),unchanged:true})
    await press('Control+z')
    await until(async()=>!(await pm.innerText()).includes('手写续句。'),'只撤销手写')
    await save()
    assert.equal(records().at(-1).state,'returned')
    assert.equal(task('custom','pending_review').resultParagraphs.at(-1),'河灯照岸。')
    assert.equal(sha(text()),checks.syntheticChapter)
    const editor=await review('fixture-candidate')
    assert((await editor.locator('.shell').innerText()).includes('河灯照岸。'))
    await click(editor,'返回写作')
    await wait(480)
    const second=await select('海改成岸。用于核对停止后台请求。')
    await click(f,'交给自配接口后台处理…')
    await wait(380)
    assert(!await dialog.isVisible(),'同窗口本书本线同一通道后续请求免确认')
    await until(()=>records().length===start+2,'本机测试服务等待回执')
    const running=task('custom','submitted')
    assert(running && records().at(-1).previewSha256===sha(second))
    await command(study?'停用并清除自配模型密钥':'撤销本会话后台授权')
    await wait(4200)
    const stopped=tasks().find(t=>t.id===running.id)
    assert(stopped.status==='failed' && !stopped.resultParagraphs)
    assert.equal(records().at(-1).state,'aborted')
    assert.equal(records().length,start+2)
    assert.equal(sha(text()),checks.syntheticChapter)
    if(!study){
      const retry=await select('撤权后的测试，本单不发。')
      await openConsent(retry)
      await press('Escape')
      await wait(550)
      assert.equal(records().length,start+2)
      await command('停用并清除自配模型密钥')
    }
    mark('consent',{firstConfirmed:true,secondQuiet:true,abortedBy:study?'clearKey':'revokeSession',promptAfterRevoke:!study})
    mark('loopback',{actualProvider:false,restoredAfterRestart:true,previewMatched:true,requests:records().slice(start),
      focusAndPositionPreserved:true,cleared:true,chapterUnchanged:true,cancelBeforeSend:true})
    return
  }
  if(step==='restart') {
    mark('restart',await checkPaper())
    assert.equal(sha(text()),checks.syntheticChapter)
    await command('本书后台工单')
    await rows.filter({hasText:'停止本机校对'}).first().waitFor()
    await shot('restart',page,'.quick-input-widget:visible')
    if(checks.subscription) {
      await choose('待审阅')
      await choose('撤回这份工单')
      await until(()=>task('subscription','withdrawn'),'重启后撤回')
      assert.equal(sha(text()),checks.syntheticChapter)
      mark('withdrawn',true)
      await command('本书后台工单')
    }
    await choose('停止本机校对')
    await command('巡检本章')
    await rows.filter({hasText:'生成排印待审候选'}).first().waitFor()
    await shot('manual',page,'.quick-input-widget:visible')
    const count=tasks().length
    await press('Escape')
    await wait(380)
    assert.equal(tasks().length,count)
    assert.equal(sha(text()),checks.syntheticChapter)
    mark('manualInspection',{off:true,cancelPreservedText:true})
    await command('新建设定或原典卡')
    await choose(study?'原典':'人物')
    await input(study?'江行手记':'沈砚')
    const card=await frame('.entity-workbench')
    assert(fs.existsSync(path.join(book,study?'sources/江行手记.md':'entities/characters/沈砚.md')))
    await shot('card',card,'.entity-workbench')
    mark('card',study?'source':'character')
    const file='tides-demo.json',src=path.join(base,file)
    const data=JSON.stringify({water_level:3.14,wind_speed:2.56},null,2)+'\r\n'
    fs.writeFileSync(src,data,{flag:'wx'})
    await command('导入实验结果副本')
    await pickPath(src)
    await dialog.waitFor()
    assert(!fs.existsSync(path.join(book,'results',file)))
    await confirm('导入副本')
    await wait(1300)
    assert.equal(fs.readFileSync(path.join(book,'results',file),'utf8'),data)
    assert.equal(fs.readFileSync(src,'utf8'),data)
    const dataPage=await frame('#root:has-text("water_level")')
    const dataText=await dataPage.locator('#root').innerText()
    for(const word of ['3.14','2.56','wind_speed'])assert(dataText.includes(word))
    await shot('data',dataPage,'#root')
    mark('result',{byteIdentical:true,metrics:2})
    const from=path.join(base,'酒馆-合成角色.json')
    const cardData=JSON.stringify({spec:'chara_card_v2',data:{name:'阿汀',description:'{{char}}守在堤上。',
      system_prompt:'不应导入的测试字段',character_book:{entries:[{keys:['灯塔'],content:'塔高八丈。'}]}}})
    fs.writeFileSync(from,cardData,{flag:'wx'})
    const role=path.join(book,'entities','characters','阿汀.md')
    for(const accept of [false,true]){
      await command('导入酒馆角色卡或世界书')
      await pickPath(from)
      await dialog.waitFor()
      assert(!fs.existsSync(role))
      assert((await dialog.innerText()).includes('灯塔'))
      if(!accept){await press('Escape');await wait(460);continue}
      await confirm('导入卡片')
    }
    await until(()=>fs.existsSync(role),'酒馆导入')
    const content=fs.readFileSync(role,'utf8')
    assert(content.includes('阿汀守在堤上') && !content.includes('不应导入'))
    assert(fs.readFileSync(path.join(book,'entities','concepts','灯塔.md'),'utf8').includes('塔高八丈'))
    assert.equal(fs.readFileSync(from,'utf8'),cardData)
    assert.equal(sha(text()),checks.syntheticChapter)
    mark('tavern',{cancelSafe:true,cards:2,skippedPrompt:true,unchanged:true})
    return
  }
  if(step==='secrets') {
    assert(checks.result?.byteIdentical && checks.syntheticChapter===sha(text()))
    await command('写作设置与引导')
    const settings=await frame('.author-setup-modal')
    await editAssistant(settings,true)
    const status = label=>settings.locator('.v5-more-options small').filter({hasText:label}).first().waitFor()
    await status('自配接口未启用')
    await settings.getByRole('button',{name:/DeepSeek Flash/}).first().click()
    await box.waitFor()
    assert.equal(await box.getAttribute('type'),'password')
    const marker='placeholder-'+randomUUID()
    await input(marker)
    await status('自配接口已保存至本机')
    assert(!fs.readFileSync(profile,'utf8').includes(marker))
    assert(!(await settings.locator('.author-setup-modal').innerText()).includes(marker))
    await click(settings,'停用并移除密钥')
    await confirm('停用并清除')
    await status('自配接口未启用')
    const scan = dir => {
      let n=0
      for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
        const file=path.join(dir,entry.name)
        if (entry.isDirectory() && entry.name!=='.git') n+=scan(file)
        if (entry.isFile()){n++; assert(!fs.readFileSync(file).includes(marker))}
      }
      return n
    }
    const bookFiles=scan(book), logFiles=scan(path.join(account,'logs'))
    await closeGuide(settings)
    assert.equal(sha(text()),checks.syntheticChapter)
    assert(!git('status','--porcelain').includes('.novel'))
    mark('syntheticPassword',{secureInput:true,removed:true,bookFiles,logFiles,matches:0})
    return
  }
  throw Error('未知的测试项目')
}
run().then(()=>process.exit(0)).catch(e=>{
  // Never print workbench contents, user's account data, model output or passwords.
  console.error(host,step,e.name,e.message.startsWith('等待超时')?e.message:e.stack?.split('\n').find(s=>/(verify-(desktop|migration)|a1[\\/](desktop|style))\.cjs:/.test(s))?.trim())
  process.exit(1)
})
