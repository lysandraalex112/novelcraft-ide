const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
module.exports=async ({page,host,book,chapter,sha,mark,until,wait,dialog,press,click,button,command,confirm,frame,shot,choose,save,dirty,study,tasks})=>{
  if(study) {
    if(await button(page,'Get Started').isVisible()) {
      await click(page,'Get Started')
      await wait(2500)
    }
    if(await page.locator('.monaco-workbench').count() && page.frames().length<=3) {
      await page.reload({waitUntil:'domcontentloaded',timeout:26000})
      await wait(5500)
    }
    await wait(450)
    for(const f of page.frames()) {
      const getStarted=button(f,'Get Started')
      if (await getStarted.isVisible().catch(()=>false)) {await getStarted.click(); await wait(2100);break}
    }
    if(!await page.locator('.monaco-workbench').count() && await button(page,'Continue').isVisible()){
      await wait(3500)
    }
    if(!await page.locator('.monaco-workbench').count() && await button(page,'Continue').isVisible()){
      mark('welcome',await page.evaluate(()=>({
        screen: document.body.innerText.match(/(?:Welcome|Onboarding|Terms of Service|Sign in|Data|Privacy|License|Consent|Get Started|Editor|Continue|Authentication|Account|Import|Choose|Settings|Telemetry|Theme|Next|Skip|Back|Cancel|Later|Decline|Open|Skip for now|Manage|Personalize|Customize)/gi)?.slice(0,38),
        controls:Array.from(document.querySelectorAll('button')).map(b=>b.innerText).filter(v=>/^(?:Go back|Skip|Skip for now|Continue|Customize|Back|Cancel|Open Editor|Choose Theme|Close|Later|No thanks)$/i.test(v)),
      })))
      throw Error('等待超时 · IDE 初始界面尚未进入编辑器')
    }
  }
  const original=fs.readFileSync(chapter,'utf8')
  const later=path.join(path.dirname(chapter),'ch-004.md')
  const fourth=fs.readFileSync(later,'utf8')
  assert(original.includes('关雨昨天拆开了家信。')&&fourth.includes('照家信里写的'))
  let automatic=false
  for(let n=0;n<12 && !automatic;n++){
    for(const f of page.frames()) if(await f.locator('.ProseMirror').first().isVisible().catch(()=>false)) automatic=true
    if(!automatic) await wait(250)
  }
  if(!automatic){
    const activeTab=page.locator('.tab').filter({hasText:'ch-001.md'}).first()
    const initial={opened:await activeTab.isVisible(),windows:page.frames().length,
      webview:await page.locator('iframe.webview.ready').count(),dialog:await dialog.isVisible()}
    mark('initialView',initial)
    if (study && initial.webview && !initial.opened) {
      for (const [i,f] of page.frames().entries()) {
        const visible=await f.evaluate(()=>document.body?.innerText.match(/(?:New File|Welcome|Sign in|Get started|Skip|Editor|Choose Theme|Next|Continue|Start|Google|open file|打开文件|登录|下一步|主题|继续|开始|跳过)/gi)?.slice(0,10)).catch(()=>null)
        if (visible) mark('surface'+i,visible)
      }
      await press('Escape')
      await wait(550)
    }
    if(!initial.opened && !initial.webview) {
      mark('startupState',await page.evaluate(()=>({
        workspace:!!document.querySelector('.monaco-workbench'),titlebar:!!document.querySelector('.part.titlebar'),
        start:!!document.querySelector('.part.editor')
      })))
    }
    if(await activeTab.isVisible() && !await dirty()) {
      await activeTab.click()
      await press('Control+w')
      await wait(650)
      await press('Control+Shift+t')
      await wait(1600)
    }
    let restored=false
    for(const f of page.frames()) if(await f.locator('.ProseMirror').first().isVisible().catch(()=>false)) restored=true
    if(!restored){
    const input=page.locator('.quick-input-widget:visible input:visible').first()
    for(let attempt=0;attempt<3 && !await input.isVisible();attempt++){
      if(study && await button(page,'Get Started').isVisible()) {await click(page,'Get Started');await wait(1500)}
      await press('Control+p')
      await wait(650)
    }
    if(!await input.isVisible() && await page.locator('.part.editor').first().isVisible()) await shot('startup',page,'.part.editor')
    await input.fill('ch-001.md')
    await choose('ch-001.md')
    if(study) {
      await wait(900)
      const ready=page.frames().some(f=>f.url()==='about:blank')
      mark('tabAfterPicker',{tabs:await page.locator('.tab').count(),ready})
    }
    }
  }
  mark('openRoute',automatic?'自动打开':'工作区快速打开')
  await wait(1600)
  const states=[]
  for(const item of page.frames()) {
    states.push(await item.evaluate(()=>({
      pm:document.querySelectorAll('.ProseMirror').length,shell:!!document.querySelector('.shell'),
      root:document.querySelector('#root')?.childElementCount,
      chapter:document.body?.innerText.includes('关雨'),editorTab:document.body?.innerText.includes('ch-001.md'),
      ready:document.readyState,iframes:Array.from(document.querySelectorAll('iframe')).map(el=>[el.id,el.className,!!el.contentDocument,
         el.contentDocument?.querySelectorAll('.ProseMirror').length])
    })).catch(()=>null))
  }
  mark('viewStates',states)
  if(!states.some(s=>s?.pm)){
    const work=page.locator('.part.editor').first()
    if(await work.isVisible()) await shot('loading',page,'.part.editor')
    else if(study) mark('available',await page.evaluate(()=>({
      visible:document.body.innerText.match(/(?:Get Started|Next|Editor|Onboarding|Agent Manager|Start|Open File|New Window|IDE|打开编辑器|编辑器|开始|Continue|Skip|Open Folder|Toggle|Sign In|Switch|工作区)/ig)?.slice(0,12),
      chooser:Array.from(document.querySelectorAll('button[title],[aria-label]')).map(el=>el.title||el.getAttribute('aria-label')).filter(n=>/editor|open folder|switch|快捷|编辑器/i.test(n)).slice(0,10)
    })))
    mark('containers',await page.evaluate(()=>Array.from(document.querySelectorAll('iframe')).map(el=>[el.className,el.clientWidth,el.clientHeight])))
  }
  const first=await frame('.ProseMirror')
  const pm=first.locator('.ProseMirror').first()
  const active=async(f,name)=>f.getByRole('button',{name,exact:true}).first().click()
  const panel=first.locator('.trace-pane')
  const head=pm.locator('p').first()
  if (study) {
    const locator=button(page,'Get Started')
    if(await locator.isVisible()) {await locator.click(); await wait(1200)}
    mark('workbench',await page.evaluate(()=>({
      overlays:Array.from(document.querySelectorAll('iframe')).map(el=>({title:el.title.slice(0,55),visible:el.offsetParent!==null,
        size:[el.clientWidth,el.clientHeight],parent:el.parentElement?.className.slice(0,100)})),
      center:document.elementFromPoint(690,400)?.tagName,
      top:document.elementFromPoint(690,400)?.className?.slice?.(0,80),
      layout:Array.from(document.querySelectorAll('.part.editor,.part.sidebar')).map(el=>[el.clientWidth,el.clientHeight]),
      captions:document.body.innerText.match(/(?:Get Started|Next|Welcome|Editor|Onboarding|Agent Manager|Start|Open File|New Window|IDE|打开编辑器|编辑器|开始|Continue|Skip|Open Folder|Toggle|Sign In|Switch|工作区|Try now|Dismiss|Back)/ig)?.slice(0,16)
    })))
  }
  try{await head.click()}catch(e){
    mark('visibility',e.message.split('\n').filter(s=>s.includes('intercept')||s.includes('not visible')).slice(0,2).map(x=>x.slice(0,160)))
    throw e
  }
  assert((await head.textContent()).includes('关雨昨天'))
  mark('openedSyntheticManuscript')
  await command('本书后台工单')
  await choose('开启本机校对')
  await confirm('开启本机校对')
  await head.click()
  await press('Control+Home')
  await press('Shift+End')
  await wait(280)
  const sel=()=>pm.evaluate(()=>window.getSelection()?.toString())
  if(await sel()!=='关雨昨天拆开了家信。'){
    mark('selectionLength',(await sel())?.length)
    await head.click({position:{x:45,y:10}})
    await press('Control+Home')
    await press('Shift+End')
    await wait(350)
  }
  assert.equal(await sel(),'关雨昨天拆开了家信。')
  await page.keyboard.insertText('关雨从没拆开那封家信。')
  await save()
  const revised=original.replace('关雨昨天拆开了家信。','关雨从没拆开那封家信。')
  assert.equal(fs.readFileSync(chapter,'utf8'),revised)
  mark('manualSave',{bom:true,crlf:true,frontMatter:true})
  const hint=first.locator('.trace-hint')
  await until(async()=>await hint.isVisible(),'保存后的关联提醒',8500)
  await hint.click()
  await panel.locator('.trace-card').first().waitFor()
  assert.equal(await panel.locator('.trace-card blockquote').first().textContent(),'照家信里写的')
  await shot('impact',first,'.shell')
  mark('relatedAfterSave',{source:1,target:4,span:'照家信里写的'})
  await active(panel,'预览核对材料')
  const prompt=await panel.locator('pre').first().textContent()
  assert(!/隐蔽备注|@note/.test(prompt))
  assert(prompt.includes('楼梯口') && prompt.includes('家信'))
  await active(panel,'保留原文')
  await panel.getByText(/已保留原文/).waitFor()
  await active(panel,'重新查找')
  await panel.getByText(/暂无待核/).waitFor()
  assert.equal(await panel.locator('.trace-card').count(),0)
  assert.equal(fs.readFileSync(later,'utf8'),fourth)
  await panel.getByText(/本机记录/).click()
  await active(panel,'恢复提醒')
  mark('muteRestore',{manuscriptUnchanged:true,privateExcluded:true})
  await active(panel,'只改这一处')
  const target=await frame('.assistant-excerpt')
  assert.equal(await target.locator('.assistant-excerpt').first().textContent(),'照家信里写的')
  const article=target.locator('.ProseMirror').first()
  assert((await article.innerText()).includes('木马肚子里'))
  await target.getByText(/^从前文找依据/).click()
  await active(target,'查找相关前文')
  const source=target.locator('.trace-picker label').filter({hasText:'从没拆开'}).first()
  await source.locator('input').check()
  await target.getByText('核对工单全文 · 截至本章',{exact:true}).click()
  const ticket=await target.getByLabel('任务预览',{exact:true}).inputValue()
  assert(ticket.includes('从没拆开') && !ticket.includes('隐蔽备注'))
  await shot('targeted',target,'.shell')
  mark('crossChapterDraft',{sourceRebuilt:true,precise:true})
  await target.locator('.assistant-head button[title^="收起"]').click()
  await article.locator('p').last().click()
  await press('End')
  await command('查依据与后文影响')
  const trace=target.locator('.trace-pane')
  await trace.locator('.trace-card').first().waitFor()
  await active(trace,'预览核对材料')
  const exact=await trace.locator('pre').first().textContent()
  const signature=fs.readFileSync(path.join(path.dirname(path.dirname(book)),'only-audit.sha256'),'utf8')
  assert.equal(sha(exact),signature)
  mark('viewPreview',{sha256:signature,privateExcluded:true})
  const dispatch=button(trace,'请订阅助手只读核对…')
  if(await dispatch.isVisible()){
    await dispatch.click()
    await dialog.waitFor()
    await press('Escape')
    await trace.getByText(/已停止本轮/).waitFor()
    mark('declinedDispatch')
  }
  if(process.env.NC_SEND_SYNTHETIC==='yes'){
    await active(trace,'预览核对材料')
    assert.equal(sha(await trace.locator('pre').first().textContent()),signature)
    await dispatch.click()
    await confirm('核对所列材料')
    try { await until(async()=>await trace.getByText(/原句核对 1 \/ 1/).isVisible(),'真实回执',125000) }
    catch(error) {
      mark('auditOutcome',{warning:await trace.locator('.assistant-warn').count(),progress:await trace.getByText(/原句核对/).count()})
      throw error
    }
    assert((await trace.innerText()).includes('助手解读'))
    await shot('receipt',target,'.shell')
    mark('subscriptionAudit',{actual:true,preview:signature,verified:true})
  }
  assert.equal(fs.readFileSync(chapter,'utf8'),revised)
  assert.equal(fs.readFileSync(later,'utf8'),fourth)
  assert.equal(tasks().length,0)
  assert.equal(await dirty(),0)
  mark('readOnlyComplete',{noTicketsWritten:true,noAccidentalChanges:true})
  if(!study && process.env.NC_SEND_SYNTHETIC!=='yes') await require('./style.cjs')({
    page,target,chapter,revised,frame,command,choose,click,press,save,wait,mark,shot,until,dirty,
  })
}
