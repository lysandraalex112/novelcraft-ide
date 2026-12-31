const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const {chromium}=require(process.env.NC_PLAYWRIGHT||'playwright')
const {pathToFileURL}=require('node:url')
const root=path.resolve(__dirname,'../..')
const out=path.join(root,'output/playwright/a1/browser')
fs.mkdirSync(out,{recursive:true})
const docs=[
  ['初冬','关雨从没拆开那封家信。','<!-- @note: 不能写入审核的私注 -->'],
  ['上灯','她在窗下剥完最后一颗花生。'],
  ['邻里','老姚在楼梯口亲口告诉关雨，备用钥匙在木马肚子里。'],
  ['归来','关雨进门，把背包放在椅背上。','她照家信里写的，从木马肚子里取出备用钥匙。'],
]
const html=pathToFileURL(path.join(root,'design','墨枢.html')).href
async function verify(browser) {
  const context=await browser.newContext({viewport:{width:1366,height:870},locale:'zh-CN'})
  const page=await context.newPage()
  const errors=[]
  page.setDefaultTimeout(6000)
  page.on('pageerror',e=>errors.push(e.message.slice(0,200)))
  await context.route(/^https?:/,r=>r.abort())
  await page.addInitScript(docs=>{
    for (const [i,[title,...paragraphs]] of docs.entries()) {
      const id='ch-00'+(i+1)
      const key='novelcraft:preview:6:novel:'+id
      if(!localStorage.getItem(key)) localStorage.setItem(key,JSON.stringify({
        title,beat:'',dismissed:[],text:'---\nid: '+id+'\ntitle: '+title+'\norder: '+(i+1)+'\n---\n'+paragraphs.join('\n\n'),
      }))
    }
  },docs)
  const button=(name,holder=page)=>holder.getByRole('button',{name,exact:true})
  const shot=name=>page.screenshot({path:path.join(out,name+'.png')})
  const editor=page.locator('.ProseMirror').first()
  const panel=page.locator('.trace-pane')
  const on=async(name)=>button(name,panel).click()
  const menu=async()=>{
    await page.locator('button.chapter-more').click()
    await page.getByText('查依据与后文影响',{exact:true}).last().click()
    await panel.locator('.trace-summary').waitFor()
  }
  try {
    await page.goto(html)
    await editor.getByText('关雨从没拆开那封家信。',{exact:true}).first().click()
    const initial=await page.evaluate(()=>Object.fromEntries(Object.entries(localStorage).filter(([k])=>k.includes('novel:ch-'))))
    await menu()
    await on('看后文影响')
    const card=panel.locator('.trace-card').first()
    await card.waitFor()
    assert.equal(await card.locator('blockquote').textContent(),'照家信里写的')
    await shot('later')
    await on('预览核对材料')
    const prompt=await panel.locator('pre').first().textContent()
    assert(!prompt.includes('私注') && !prompt.includes('@note'))
    assert(prompt.includes('备用钥匙') && prompt.includes('楼梯口'))
    await on('保留原文')
    await panel.getByText(/已保留原文/).waitFor()
    await on('重新查找')
    assert.equal(await panel.locator('.trace-card').count(),0)
    await panel.getByText(/本机记录/).click()
    await on('恢复提醒')
    await card.waitFor()
    await on('只改这一处')
    const preview=page.locator('.assistant-excerpt')
    await preview.waitFor()
    assert.equal(await preview.textContent(),'照家信里写的')
    assert((await editor.innerText()).includes('木马肚子里'))
    await shot('precise')
    await page.getByText(/^参考我的写法/).first().click()
    await button('开启本机学习').click()
    await button('暂停学习').waitFor()
    await button('暂停学习').click()
    await button('开启本机学习').waitFor()
    const after=await page.evaluate(()=>Object.fromEntries(Object.entries(localStorage).filter(([k])=>k.includes('novel:ch-'))))
    assert.deepEqual(after,initial)
    await page.getByRole('tab',{name:'查依据',exact:true}).click()
    await on('查本章')
    await card.waitFor()
    await page.setViewportSize({width:486,height:760})
    await page.waitForTimeout(350)
    await shot('narrow')
    for(const scope of [panel,page.locator('.assistant-tabs')]) {
      const size=await scope.evaluate(e=>[e.scrollWidth,e.clientWidth,e.clientHeight])
      assert(size[0]<=size[1]+1 && size[2]>20,JSON.stringify(size))
    }
    await page.setViewportSize({width:1366,height:870})
    await on('通查全书')
    await panel.getByText(/4 章整理/).waitFor()
    await panel.getByLabel('核对视角').selectOption('reader')
    await panel.getByText(/按行文顺序对读/).waitFor()
    assert.equal(await panel.locator('.trace-card').count(),0)
    assert.deepEqual(errors,[])
    const report={later:'照家信里写的',privateExcluded:true,muteAndRestore:true,precise:true,
      originalUnchanged:true,styleToggle:true,modes:4,reader:true,narrow:true,errors}
    fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2))
    console.log(report)
  } catch(e) {
    await shot('failure')
    console.log(errors,(await page.locator('body').innerText()).slice(0,500))
    throw e
  } finally {await context.close()}
}
;(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-gpu','--disable-extensions']})
  try {await verify(browser)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
