// This fixture is reachable only through verify-desktop.ps1's isolated profiles.
// The user-facing data transfer goes to the local HTTPS double, never to a subscription.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

module.exports = async function verifyMigration({
  page, step, host, base, book, profile, shelf, title, oldRaw, sha, mark, checks, until, wait, quick, dialog, box, press,
  click, button, command, input, pickPath, confirm, frame, shot, choose,
}) {
  const study = host === 'ag'
  const fixture = process.env.NC_HTTPS
  assert(path.dirname(fixture) === os.tmpdir() && /^nc-https-[a-zA-Z0-9]{6}$/.test(path.basename(fixture)))
  const url = fs.readFileSync(path.join(fixture, 'url.txt'), 'utf8')
  assert(/^https:\/\/127\.0\.0\.1:\d+\/fixture\/chat\/completions$/.test(url))
  const model = 'smoke-' + host
  const log = path.join(fixture,'observations.json')
  const records = () => fs.existsSync(log) ? JSON.parse(fs.readFileSync(log,'utf8')).filter(x => x.model === model && x.migration) : []
  const source = path.join(base,'旧书 只读')
  const chapter = path.join(book,'chapters','vol-01','ch-0001.md')
  const draftPath = path.join(book,'.novel','drafts','world')
  const drafts = () => fs.existsSync(draftPath) ? fs.readdirSync(draftPath).filter(n => n.endsWith('.json')) : []
  const original = oldRaw + '\r\n河灯照海。风里飞过一只青色纸鸢。\r\n'
  const file = path.join(source,'第一章.md')
  const outline = '# 细纲\r\n渡口相遇。\r\n<!-- @note: 不入模型 -->\r\n'
  const before = () => fs.readdirSync(source).map(f => sha(fs.readFileSync(path.join(source, f)))).sort()
  if (step === 'migrate') {
    assert(!fs.existsSync(profile))
    fs.mkdirSync(source)
    fs.writeFileSync(file, original, { flag:'wx' })
    if (study) {
      fs.writeFileSync(path.join(source,'旧设定.md'), '## 沈砚\r\n纸鸢是白色的。\r\n## 江州\r\n渡口。', { flag:'wx' })
      fs.writeFileSync(path.join(source,'细纲.txt'), outline, { flag:'wx' })
      fs.writeFileSync(path.join(source,'AGENTS.md'), '暗记字样', { flag:'wx' })
    }
    const hashes = before()
    const start = records().length
    if (study && await button(page,'Get Started').isVisible()) { await click(page,'Get Started'); await wait(1400) }
    const f = await frame('.author-setup-modal')
    const m = f.locator('.author-setup-modal')
    const advance = () => m.locator('.setup-primary').click()
    const browse = async (target, selected) => {
      await m.locator('[data-browse="' + target + '"]').click()
      if (selected) await pickPath(selected)
      else { await box.waitFor(); await press('Escape'); await quick.waitFor({state:'hidden'}) }
      await m.and(f.locator('[aria-busy=false]')).waitFor()
    }
    await browse('openBook')
    await click(m, '导入已有小说…')
    await browse(study ? 'importFolder' : 'importFiles', study ? source + path.sep : file)
    await m.locator('[data-scene="' + (study ? 'B' : 'A') + '"]').waitFor()
    assert(!await m.getByText(/暗记字样|校样勿发|江岸稍明/).count())
    await shot('import-initial', f, '.author-setup-modal')
    await advance()
    await m.locator('[data-choice=' + (study ? 'scholar' : 'light') + ']').click()
    await advance()
    await click(m, study ? 'Antigravity 深色' : '宣纸暖白')
    await advance()
    if (study) {
      const program = path.join(base,'合成程序.exe')
      fs.writeFileSync(program, '路径检查用空壳，不执行', {flag:'wx'})
      await browse('simulator', program)
      await browse('exchange', source + path.sep)
      assert.equal(path.relative(program,await m.locator('[data-field=simulator] output').innerText()),'')
      assert.equal(path.relative(source,await m.locator('[data-field=exchange] output').innerText()),'')
      await shot('study-paths', f, '.author-setup-modal')
    } else {
      await browse('tavern')
      assert(!await m.getByRole('button',{name:'移除所选酒馆卡'}).count())
    }
    await advance()
    await m.locator('.v5-connection').click()
    await click(m,'自配接口')
    await click(m,'自定义 HTTPS 端点…')
    for (const [i,value] of [url, model, 'placeholder-' + model].entries()) {
      await box.waitFor()
      assert.equal(await box.getAttribute('type') === 'password', i === 2)
      await input(value)
    }
    await m.getByText('自配接口已保存至本机',{exact:true}).first().waitFor()
    await advance()
    await browse('shelf',shelf + path.sep)
    await advance()
    await m.locator('[data-scene="' + (study ? 'B' : 'A') + '"]').waitFor()
    if (study) {
      const tavern = path.join(base,'夏织.json')
      fs.writeFileSync(tavern, JSON.stringify({name:'夏织', description:'雨里撑着伞。', system_prompt:'暗记字样'}), { flag:'wx' })
      await browse('tavern', tavern)
      assert.equal(await m.locator('[data-map]').count(), 4)
    }
    await m.getByLabel('迁入后的书名').fill(title)
    await m.getByRole('checkbox', {name:study ? /核对旧设定/ : /通读正文/}).click()
    assert.equal(await m.getByRole('checkbox',{checked:true}).count(), study ? 1 : 2)
    await shot('import-final', f, '.author-setup-modal')
    await advance()
    await dialog.waitFor()
    assert((await dialog.innerText()).includes('127.0.0.1'))
    assert(!fs.existsSync(book))
    await press('Escape')
    await until(() => !fs.readdirSync(shelf).length, '取消后清理临时目录')
    assert(!fs.existsSync(profile))
    assert.deepEqual(hashes,before())
    assert.equal(records().length,start)
    await advance()
    await dialog.waitFor()
    await shot('import-consent',page,'.monaco-dialog-box:visible')
    mark('importSelection', { scene:study?'B':'A', hashes, start, cancelled:true, callsBeforeConsent:0, title })
    await confirm('同意本次分批处理')
    await until(() => fs.existsSync(chapter), '书稿迁入', 15000)
    return
  }
  assert.equal(step,'imported')
  const { hashes, start } = checks.importSelection
  const text = (name) => fs.readFileSync(path.join(book, name), 'utf8')
  const readChapter = () => fs.readFileSync(chapter, 'utf8')
  const verifyOriginals = () => {
    assert.deepEqual(before(), hashes)
    assert.equal(readChapter(), original)
    assert.equal(fs.readFileSync(file, 'utf8'), original)
  }
  const safeManifest = text('.novel/import-manifest.json')
  assert(!/题下注|校样勿发|暗记字样|旧书 只读|\\Users\\|placeholder-/.test(safeManifest))
  assert.equal(JSON.parse(safeManifest).files.length, study ? 4 : 1)
  assert(!fs.readFileSync(profile,'utf8').includes('placeholder-'))
  const f = await frame('.ProseMirror')
  const pm = f.locator('.ProseMirror').first()
  await pm.locator('p').last().click()
  await press('Control+End')
  const position = () => pm.evaluate(el => {
    const sel = el.ownerDocument.getSelection()
    return [el.contains(el.ownerDocument.activeElement),sel.focusOffset,el.contains(sel.focusNode),el.closest('.shell').dataset.theme]
  })
  const cursor = await position()
  assert(cursor[0] && cursor[2])
  assert.equal(cursor[3],study?'antigravity':'xuan')
  verifyOriginals()
  if (study) {
    assert.equal(text('plots/outline.md'),outline)
    assert(text('world/沈砚.md').includes('纸鸢是白色'))
    assert(text('world/江州.md').includes('渡口'))
    assert(text('world/夏织.md').includes('雨里撑着伞') && !text('world/夏织.md').includes('暗记字样'))
  } else {
    assert(text('plots/outline.md').includes('故事大纲'))
    assert(text('world/角色小卡.md').includes('角色小卡'))
  }
  const names = () => fs.readdirSync(path.join(book,'world')).sort()
  const originalCards = names()
  const cardHashes = () => originalCards.map(n => sha(text('world/'+n)))
  const manual = cardHashes()
  await until(()=>records().length===start+1,'获准后的唯一请求',15000)
  assert.equal(records().at(-1).migration,study?'audit':'extract')
  assert.equal(records().at(-1).state,'received','光标定位时仍须在等待回执')
  await until(()=>drafts().length===1,'待核对设定',16000)
  await wait(690)
  assert.equal(records().at(-1).state,'returned')
  assert.equal(records().length,start+1)
  assert(!await quick.isVisible() && !await dialog.isVisible())
  assert.deepEqual(await position(),cursor)
  assert.deepEqual(names(),originalCards)
  assert.equal(await page.locator('.tab.dirty').count(),0)
  const git = (...args) => execFileSync('git',args,{cwd:book, encoding:'utf8', windowsHide:true, stdio:'pipe'}).trim()
  assert.equal(git('status','--porcelain'),'')
  assert(!git('ls-files').split('\n').some(n=>n.startsWith('.novel/')))
  verifyOriginals()
  mark('arrival',{original:sha(original),manualCards:originalCards.length,quiet:true,secretExcluded:true,requests:1})
  await command('核对与补提设定')
  await choose(study?'纸鸢颜色':'江岸')
  await dialog.waitFor()
  await shot('import-review',page,'.monaco-dialog-box:visible')
  if (study) {
    assert(!(await dialog.innerText()).includes('采纳'))
    await confirm('标为已阅')
    assert.deepEqual(names(),originalCards)
  } else {
    await confirm('编辑')
    await input('江岸新渡')
    await input('河灯映着新渡口。')
    assert.deepEqual(names(),originalCards)
    await command('核对与补提设定')
    await choose('江岸新渡')
    await confirm('采纳为新卡')
    await until(()=>names().length===originalCards.length+1,'采纳新卡')
    assert(text('world/江岸新渡.md').includes('河灯映着新渡口。'))
  }
  await until(()=>!drafts().length,'草稿核对完成')
  assert.deepEqual(manual,cardHashes())
  verifyOriginals()
  await command('停用并清除自配模型密钥')
  assert.equal(records().length,start+1)
  mark('migration',{scenario:study?'B':'A',action:study?'audit':'edit-adopt',sourceUnchanged:true,
    manualCardsPreserved:true,manuscriptIdentical:true,focusPreserved:true,isolatedEndpoint:true})
}
