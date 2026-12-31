import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { RevisionTaskRecord } from '../../packages/core/src/types.ts'
import { chapterFromText } from '../../packages/core/src/codec.ts'

const ROOT = path.resolve(import.meta.dir, '../..')
const HTML_PATH = path.join(ROOT, 'design', '墨枢.html')
const OUT_DIR = process.env.NC_OUT || path.join(ROOT, 'output', 'playwright', 'a1','regression')
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

fs.mkdirSync(OUT_DIR, { recursive: true })
assert(fs.existsSync(HTML_PATH), `Missing ${HTML_PATH}; run bun run build first.`)
assert(fs.existsSync(CHROME), `Chrome not found at ${CHROME}`)

const htmlBytes = fs.readFileSync(HTML_PATH)
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch() {
    return new Response(htmlBytes, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  },
})
const url = `http://127.0.0.1:${server.port}/`

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-cdp-'))
const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'pipe'] },
)

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function getWsUrl(): Promise<string> {
  return new Promise((resolve, reject) => {
    let buf = ''
    const timer = setTimeout(() => reject(new Error('Timed out waiting for Chrome DevTools WS URL')), 15000)
    chrome.stderr!.on('data', (chunk) => {
      buf += String(chunk)
      const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/)
      if (m) {
        clearTimeout(timer)
        resolve(m[1])
      }
    })
    chrome.on('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`Chrome exited early with code ${code}: ${buf}`))
    })
  })
}

class CDPClient {
  private ws: WebSocket
  private seq = 0
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  constructor(wsUrl: string) {
    this.ws = new WebSocket(wsUrl)
  }
  async ready() {
    await new Promise<void>((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve(), { once: true })
      this.ws.addEventListener('error', (e) => reject(new Error('WS error: ' + String(e))), { once: true })
    })
    this.ws.addEventListener('message', (evt) => {
      const msg = JSON.parse(String(evt.data)) as { id?: number; result?: unknown; error?: { message: string } }
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!
        this.pending.delete(msg.id)
        if (msg.error) p.reject(new Error(msg.error.message))
        else p.resolve(msg.result)
      }
    })
  }
  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
    const id = ++this.seq
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params }
    this.ws.send(JSON.stringify(payload))
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP timeout: ${method}`))
      }, 15000)
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer)
          resolve((v ?? {}) as Record<string, unknown>)
        },
        reject: (e) => {
          clearTimeout(timer)
          reject(e)
        },
      })
    })
  }
  close() {
    this.ws.close()
  }
}

async function run() {
  let cdp: CDPClient | undefined
  try {
    const browserWs = await getWsUrl()
    cdp = new CDPClient(browserWs)
    await cdp.ready()

    const { targetId } = (await cdp.send('Target.createTarget', { url: 'about:blank' })) as { targetId: string }
    const { sessionId } = (await cdp.send('Target.attachToTarget', { targetId, flatten: true })) as {
      sessionId: string
    }
    const call = (method: string, params: Record<string, unknown> = {}) => cdp!.send(method, params, sessionId)
    const evalJs = async <T extends unknown = unknown>(expression: string): Promise<T> => {
      const res = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      const exc = res.exceptionDetails as { text?: string; exception?: { description?: string } } | undefined
      if (exc) throw new Error(exc.exception?.description ?? exc.text ?? 'JS evaluation error')
      return (res.result as { value: T }).value
    }
    const screenshot = async (name: string) => {
      const res = await call('Page.captureScreenshot', { format: 'png' })
      fs.writeFileSync(path.join(OUT_DIR, name), Buffer.from(String(res.data), 'base64'))
    }
    const setViewport = async (width: number, height: number) => {
      await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      await wait(150)
    }

    // Replay a bubbling host key listener in an isolated page. This exercises the
    // shipped webview bridge, without connecting to an IDE or reading any manuscript.
    async function verifyPaperLayout() {
      await call('Page.navigate', { url: url + '?paper' })
      for (let i = 0; i < 60; i++) {
        if (await evalJs<boolean>(`!!document.querySelector('.ProseMirror p:nth-child(43)')`)) break
        await wait(100)
      }
      for (const width of [1920, 1363, 1140, 660, 418, 360, 320]) {
        await setViewport(width, 800)
        const state = await evalJs<{
          stable: boolean; centered: boolean; visible: boolean; fits: boolean; restored: boolean
        }>(`(async () => {
          const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const scroller = document.querySelector('.scroller')
          const paper = document.querySelector('.paper article')
          const editor = document.querySelector('.ProseMirror')
          const line = editor.children[42]
          const bar = document.querySelector('.workspace > .toolbar')
          const bounds = scroller.getBoundingClientRect()
          const geometry = () => {
            const rect = paper.getBoundingClientRect()
            return [rect.left, rect.width, line.getBoundingClientRect().top, scroller.scrollTop]
          }
          editor.focus()
          line.scrollIntoView({block:'center'})
          const range = document.createRange()
          range.selectNodeContents(line)
          const selection = getSelection()
          selection.removeAllRanges()
          selection.addRange(range)
          await settle()
          const before = geometry()
          const original = selection.toString()
          const unchanged = () => geometry().every((x, i) => Math.abs(x - before[i]) < 1)
          editor.dispatchEvent(new KeyboardEvent('keydown',{key:'m',ctrlKey:true,altKey:true,bubbles:true,cancelable:true}))
          await settle()
          const field = document.querySelector('.is-composer textarea')
          const rect = field.getBoundingClientRect()
          const visible = document.activeElement === field && rect.left >= bounds.left && rect.right <= bounds.right &&
            rect.top >= bounds.top && rect.bottom <= bounds.bottom &&
            (innerWidth < 1363 || rect.left > paper.getBoundingClientRect().right)
          const fits = bar.scrollWidth <= bar.clientWidth && scroller.scrollWidth <= scroller.clientWidth &&
            bar.querySelector('.chapter-more').getBoundingClientRect().right <= bar.getBoundingClientRect().right
          const during = unchanged()
          field.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))
          await settle()
          return {stable:during && unchanged(), visible, fits,
            centered:Math.abs(before[0] + before[1]/2 - bounds.left - bounds.width/2) <= (innerWidth <= 520 ? 8 : 1),
            restored:!!original && selection.toString() === original && !document.querySelector('.margin-column')}
        })()`)
        assert.deepEqual(state, {stable:true, centered:true, visible:true, fits:true, restored:true},
          width + 'px 批注或版心发生偏移 ' + JSON.stringify(state))
      }
      await setViewport(1440, 900)
      console.log('✓ 模拟宿主 7 档宽度批注复验通过，正文位置、选区、滚动和工具栏稳定')
    }

    async function verifyNoteEditing() {
      for (const width of [1440, 418]) {
        await setViewport(width, 820)
        await call('Page.navigate', { url: url + '?notes' })
        for (let i = 0; i < 60; i++) {
          if (await evalJs<boolean>(`!!document.querySelector('.ProseMirror p:nth-child(43)')`)) break
          await wait(100)
        }
        const hit = await evalJs<{ x: number; y: number; scroll: number; isolated: boolean; backward: boolean }>(`
          (async () => {
            const settle = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
            const q = s => document.querySelector(s)
            const editor = q('.ProseMirror')
            const scroller = q('.scroller')
            const isolated = !editor.querySelector('.math-inline,.md-bold') &&
              [...editor.querySelectorAll('.md-syntax-hide')].filter(e => e.textContent.includes('@note:')).length === 2
            editor.focus()
            const text = editor.children[40].firstChild
            getSelection().setBaseAndExtent(text, 7, text, 1)
            await settle()
            q('.preset-segment button[title^="考据"]').click()
            await settle()
            const sel = getSelection()
            const backward = sel.anchorOffset === 7 && sel.focusOffset === 1
            editor.children[41].scrollIntoView({block:'center'})
            await settle()
            const r = editor.children[41].querySelector('.note-pill').getBoundingClientRect()
            return {x:r.left+r.width/2,y:r.top+r.height/2,scroll:scroller.scrollTop,isolated,backward}
          })()`)
        assert(hit.isolated && hit.backward, '批注中的公式混入正文或档位切换改变了选区方向')
        for (const type of ['mousePressed', 'mouseReleased']) {
          await call('Input.dispatchMouseEvent', { type, x: hit.x, y: hit.y, button: 'left', clickCount: 1 })
        }
        await wait(180)
        const target = await evalJs(`(() => {
          const card = document.querySelector('.is-composer')
          const field = card?.querySelector('textarea')
          return [card?.querySelector('b').textContent,document.querySelector('.scroller').scrollTop,
            field === document.activeElement,field?.getBoundingClientRect().bottom <= innerHeight]
        })()`)
        assert.deepEqual(target, ['¶42', hit.scroll, true, true], '同文批注定位、焦点或滚动位置有误')
        await evalJs(`(() => {
          const field = document.querySelector('.is-composer textarea')
          field.select()
        })()`)
        await call('Input.insertText', { text: '只改第二条' })
        await evalJs(`document.querySelector('.is-composer button[type=submit]').click()`)
        for (let i = 0; i < 30; i++) {
          if (await evalJs<boolean>(`!!window.noteUpdate`)) break
          await wait(50)
        }
        const changes = await evalJs(`[window.noteUpdate?.[1], window.noteUpdate?.[41]]`)
        assert.deepEqual(changes, ['岸边<!-- @note: 核对 $v=3$ 和 **原典** -->。', '江心<!-- @note: 只改第二条 -->。'])
      }
      await setViewport(1440, 900)
      console.log('✓ 反向选区、私注内公式、宽窄栏精确修改第 42 段同文批注通过')
    }

    async function verifyAnnotatedTokens() {
      const raw = '$$  v=  3.2\\,\\mathrm{m/s}  $$'
      const lines = [
        '舟上逐项核对。', raw + '<!-- @note: 核对 $v=4$ -->',
        '水温 18.2 ℃ [@survey#A:run_17]<!-- @note: 勿动 -->。', '灯尽酒阑，直到深夜小雨见潮水返流才渡河。',
      ]
      const chapter = chapterFromText(lines.join('\n\n'), '14', '\n', 'chapters/14.md')
      const entries = [
        {name:'小雨', id:'xiayu', kind:'人物', summary:'渡船', detail:'', origin:'样书'},
        {name:'江行调查', id:'survey', kind:'资料', summary:'水温', detail:'', origin:'样书',
          variants:[{id:'A',label:'甲本',text:'潮汛'}]},
      ]
      await setViewport(1300, 810)
      const { identifier } = await call('Page.addScriptToEvaluateOnNewDocument', {source:`
        window.updates = []
        window.acquireVsCodeApi = () => ({
          getState:()=>({}), setState:()=>{},
          postMessage(m) {
            if (m.type==='ready') window.postMessage({type:'document',state:{
              chapter:${JSON.stringify(chapter)},entries:${JSON.stringify(entries)},
              version:1,example:false,canUndo:true,canRedo:true,agentAvailable:true,tasks:[],rawBranch:'main'
            }},'*')
            if (m.type==='update') {
              window.updates.push(m.lines)
              window.postMessage({type:'ack',version:m.version+1},'*')
            }
          }
        })
      `})
      await call('Page.navigate', {url: url + '?tokens'})
      for (let i = 0; i < 60; i++) {
        if (await evalJs<boolean>(`!!document.querySelector('.ProseMirror .math-display')`)) break
        await wait(100)
      }
      await call('Page.removeScriptToEvaluateOnNewDocument', {identifier})
      const clickWidget = async (kind: 'math' | 'cite') => {
        const hit = await evalJs<{x:number;y:number}>(`(() => {
          const r = document.querySelector('.ProseMirror [data-token-widget="${kind}"]').getBoundingClientRect()
          return {x:r.left+r.width/2, y:r.top+r.height/2}
        })()`)
        for (const type of ['mousePressed','mouseReleased']) {
          await call('Input.dispatchMouseEvent', {type,...hit,button:'left',clickCount:1})
        }
        await wait(150)
      }
      const edit = async (selector: string, original: string, replacement: string) => {
        const field = `document.querySelector('${selector}')`
        const toggle = "document.querySelector('.formula-source-toggle').click()"
        await evalJs(toggle)
        assert.equal(await evalJs(`${field}.value`), original)
        await evalJs(`${field}.select()`)
        await call('Input.insertText', {text: replacement})
        await evalJs(toggle)
        await evalJs(toggle)
        assert.equal(await evalJs(`${field}.value`), replacement)
        for (const [width, height] of [[418,670], [320,640], [420,306], [1220,780]]) {
          await setViewport(width, height)
          assert(await evalJs<boolean>(`(() => {
            const card = document.querySelector('.formula-popover,.citation-popover')
            const r = card.getBoundingClientRect()
            const target = document.querySelector('.is-editing-target').getBoundingClientRect()
            return r.left >= 11 && r.right <= innerWidth-11 && r.top >= 11 && r.bottom <= innerHeight-11 &&
              card.scrollWidth <= card.clientWidth + 1 && (innerHeight < 400 ||
              (r.bottom <= target.top || r.top >= target.bottom))
          })()`), `${selector} 在 ${width}×${height} 漂移、出界或遮挡目标`)
        }
        await evalJs("document.querySelector('.formula-done-btn').click()")
        await wait(380)
      }
      // Reflow the scroller only, as an in-editor split does without a window resize.
      await evalJs(`(() => {
        const el = document.querySelector('.ProseMirror')
        el.focus()
        const walker = document.createTreeWalker(el.children[3], NodeFilter.SHOW_TEXT)
        while(walker.nextNode()) {
          const node=walker.currentNode, start=node.data.indexOf('小雨')
          if(start>=0){getSelection().setBaseAndExtent(node,start+2,node,start);break}
        }
      })()`)
      await wait(160)
      await evalJs("document.querySelector('.scroller').style.maxWidth='665px'")
      await wait(180)
      assert(await evalJs<boolean>(`(() => {
        const menu = document.querySelector('.selection-actions').getBoundingClientRect()
        const range = getSelection().getRangeAt(0).getBoundingClientRect()
        const pane = document.querySelector('.scroller').getBoundingClientRect()
        return getSelection().toString()==='小雨' && menu.right<=pane.right-7 && menu.bottom<range.top &&
          Math.abs(menu.left + menu.right - range.left - range.right)<3
      })()`), '分栏后菜单未跟随选区')
      await evalJs("document.querySelector('.scroller').style.maxWidth=''")
      await wait(180)
      await clickWidget('math')
      await edit('.formula-source-row textarea', 'v=  3.2\\,\\mathrm{m/s}', 'v=  3.4\\,\\mathrm{m/s}')
      lines[1] = lines[1].replace('3.2','3.4')
      assert.deepEqual(await evalJs('window.updates.at(-1)'),lines)
      await evalJs(`document.querySelector('.preset-segment button[title^="考据"]').click()`)
      await wait(180)
      await clickWidget('cite')
      await edit('.cite-pop-source', '[@survey#A:run_17]', '[@survey#A:run_18]')
      lines[2] = lines[2].replace('run_17','run_18')
      assert.deepEqual(await evalJs('window.updates.at(-1)'),lines)
      assert.equal(await evalJs("document.querySelectorAll('.ProseMirror .note-pill').length"),2)
      console.log('✓ 分栏选区锚点、独立公式与引文改源码、窄窗重排及相邻私注完整性通过')
    }

    async function verifyWebviewHistory() {
      const chapter = chapterFromText('---\ntitle: 问潮\n---\n他没追问潮汛。','06','\n','chapters/06.md')
      const longChapter = chapterFromText(Array(90).fill('他低头看去。掌心凝出一层薄霜，沿着铜环悄然爬上了门缝。').join('\n\n'),
        '09', '\n', 'chapters/09.md')
      const annotated = [...longChapter.paragraphs]
      annotated[1] = '岸边<!-- @note: 核对 $v=3$ 和 **原典** -->。'
      annotated[41] = '江心<!-- @note: 核对 $v=3$ 和 **原典** -->。'
      const noteChapter = chapterFromText(annotated.join('\n\n'), '10', '\n', 'chapters/10.md')
      const task: RevisionTaskRecord = {
        id:'review-1', title:'核对潮汛', branch:'main', channel:'host', chapterId:chapter.id,
        chapterTitle:'问潮', sourcePath:'chapters/06.md', selectionText:'他没追问潮汛。',
        line:0, fromOffset:0, toOffset:7, instruction:'斟酌用词', status:'pending_review',
        createdAt:'2026-08-01T01:00:00Z', updatedAt:'2026-08-01T02:00:00Z', taskPath:'task.md',
        command:'', baseParagraphs:['他没追问潮汛。'], resultParagraphs:['他没再问潮汛。'],
        receiptSource:'simulated', receiptVersion:'1',
      }
      await call('Page.addScriptToEvaluateOnNewDocument', {source:`
        window.historyProbe = { commands: [], bubbled: [] }
        window.readingProbe = { task: ${JSON.stringify(task)}, requests: [] }
        window.addEventListener('keydown', e=>{
          if ((e.ctrlKey || e.metaKey) && ['y','z'].includes(e.key)) window.historyProbe.bubbled.push(e.key)
        })
        window.acquireVsCodeApi = () => ({
          getState:()=>({}), setState:()=>{},
          postMessage(m){
            if (m.type==='ready') window.postMessage({ type:'document', state: {
              version:1, chapter:location.search === '?notes' ? ${JSON.stringify(noteChapter)} :
                location.search === '?paper' ? ${JSON.stringify(longChapter)} : ${JSON.stringify(chapter)},
              entries:[], example:false, canUndo:true, canRedo:true, agentAvailable:true,
              tasks:[window.readingProbe.task], rawBranch:'main'
            }}, '*')
            if (m.type==='update' && location.search==='?notes') window.noteUpdate=m.lines
            if (m.type==='reading') {
              const {requests,task} = window.readingProbe
              requests.push(m.request.action)
              const result = m.request.action==='find'
                ? {status:'ready',session:'test',truncated:false,passages:[{
                    source:task.sourcePath,title:task.chapterTitle,line:0,start:0,
                    text:task.selectionText,candidate:task.resultParagraphs[0]
                  }]}
                : {status:m.request.action==='stash'?'stashed':'stale'}
              window.postMessage({type:'readingResult',requestId:m.requestId,result},'*')
            }
            if (['undo','redo'].includes(m.type)) window.historyProbe.commands.push(m.type)
          }
        })
      `})
      await verifyPaperLayout()
      await verifyNoteEditing()
      await verifyAnnotatedTokens()
      await call('Page.navigate',{url:url+'?history'})
      for (let i=0;i<60;i++) {
        if (await evalJs<boolean>(`!!window.historyProbe && !!document.querySelector('.ProseMirror')`)) break
        await wait(100)
      }
      await wait(120)
      const result = await evalJs(`
        (() => {
          const editor = document.querySelector('.ProseMirror')
          const press = (el,key,options={}) => el.dispatchEvent(new KeyboardEvent('keydown',
            {key,ctrlKey:true,bubbles:true,cancelable:true,...options}))
          editor.focus()
          press(editor,'z'); press(editor,'y'); press(editor,'z',{shiftKey:true})
          press(editor,'z',{repeat:true}); press(editor,'z',{isComposing:true})
          const dialog = document.createElement('dialog')
          document.body.append(dialog)
          const elements = ['textarea','input','button'].map(tag=>dialog.appendChild(document.createElement(tag)))
          dialog.showModal()
          const defaults = elements.map(el=>{
            el.focus()
            return [press(el,'z'),press(el,'y')]
          })
          dialog.close()
          dialog.remove()
          return {...window.historyProbe, defaults}
        })()
      `)
      assert.deepEqual(result, {
        commands:['undo','redo','redo'], bubbled:[], defaults:[[true,true],[true,true],[false,false]],
      }, '正文撤销被重复转发，或候选输入框失去本地历史')
      console.log('✓ 模拟宿主按键转发通过。正文每键一笔，连按和组词不触发，输入框保留原生历史')
      // Simulate host updates arriving between press and release. The author
      // must still be able to save their edit even if the task disappears.
      const receipt = await evalJs(`
        (async () => {
          const waitFor = async (read, label) => {
            for (let i=0; i<80; i++) {
              const el=read()
              if (el) return el
              await new Promise(r=>setTimeout(r,25))
            }
            throw Error('未找到' + label)
          }
          const byText = label => Array.from(document.querySelectorAll('button,[role=menuitem]'))
            .find(el=>el.textContent.includes(label))
          const {task,requests}=window.readingProbe
          const editor=document.querySelector('.ProseMirror')
          const original=editor.textContent
          document.querySelector('[aria-label="更多操作"]').click()
          ;(await waitFor(()=>byText('本章改稿任务'),'本章任务')).click()
          ;(await waitFor(()=>byText('核对候选稿'),'核对候选稿')).click()
          const field=await waitFor(()=>document.querySelector('.reading-sheet label textarea'),'候选稿')
          const manual='他没再问起潮汛。'
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,manual)
          field.dispatchEvent(new Event('input',{bubbles:true}))
          const apply=await waitFor(()=>byText('应用到「问潮」'),'应用')
          if(apply.disabled) throw Error('当前回执不可核对')
          apply.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))
          window.postMessage({type:'tasks',tasks:[{...task,receiptVersion:'2'}]},'*')
          await waitFor(()=>byText('应用到「问潮」')?.disabled,'新回执导致旧按钮停用')
          apply.dispatchEvent(new PointerEvent('pointerup',{bubbles:true}))
          apply.click()
          const updated=document.querySelector('.reading-sheet').textContent.includes('已有新回执')
          window.postMessage({type:'tasks',tasks:[]},'*')
          await waitFor(()=>document.querySelector('.reading-sheet').textContent.includes('已退出待审'),'任务退出提示')
          const disabled=byText('应用到「问潮」')?.disabled
          byText('暂存本机').click()
          await waitFor(()=>document.querySelector('.reading-sheet').textContent.includes('已暂存'),'保留手改')
          return {requests,updated,disabled,preserved:field.value===manual && editor.textContent===original}
        })()
      `)
      assert.deepEqual(receipt, {
        requests:['find','stash'], updated:true, disabled:true, preserved:true,
      },'旧回执仍能派发应用，或任务消失后丢失手改')
      console.log('✓ 模拟新回执与撤回通过。旧按钮停用，手改可暂存，未请求改写正文')
    }

    await call('Page.enable')
    await call('Runtime.enable')
    await setViewport(1440, 900)
    if (process.argv.includes('--history-only')) return await verifyWebviewHistory()
    await call('Page.navigate', { url })

    // Wait for ProseMirror editor mount
    for (let i = 0; i < 60; i++) {
      const mounted = await evalJs<boolean>(`!!document.querySelector('.ProseMirror')`)
      if (mounted) break
      await wait(100)
    }
    assert(await evalJs<boolean>(`!!document.querySelector('.ProseMirror')`), 'ProseMirror editor did not mount')
    console.log('✓ 墨枢预览页已挂载')

    // 1. 深浅主题切换与计算背景色验证
    const themeCheck = await evalJs<{ lightBg: string; darkBg: string; switched: boolean }>(`
      (async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const btn = Array.from(document.querySelectorAll('button')).find(b => /外观|排版|纸面/.test(b.textContent || '') || /外观|排版/.test(b.getAttribute('title') || '') || /外观|排版/.test(b.getAttribute('aria-label') || ''));
        if (!btn) return { lightBg: '', darkBg: '', switched: false };
        btn.click(); await wait(120);
        const pickTheme = label => {
          const b = Array.from(document.querySelectorAll('dialog button, .appearance button')).find(el => (el.textContent || '').trim() === label);
          b?.click();
        };
        pickTheme('宣纸'); await wait(120);
        const lightBg = getComputedStyle(document.querySelector('.shell') || document.body).backgroundColor;
        pickTheme('墨玉'); await wait(120);
        const darkBg = getComputedStyle(document.querySelector('.shell') || document.body).backgroundColor;
        return { lightBg, darkBg, switched: lightBg !== darkBg && !!lightBg && !!darkBg };
      })()
    `)
    assert(themeCheck.switched, `Theme switch failed: ${JSON.stringify(themeCheck)}`)
    await screenshot('theme-dark-1440.png')
    // Switch back to Xuan paper and close dialog
    await evalJs(`
      (() => {
        Array.from(document.querySelectorAll('dialog button, .appearance button')).find(el => (el.textContent || '').trim() === '宣纸')?.click();
        document.querySelector('dialog header button')?.click();
      })()
    `)
    await wait(120)
    await screenshot('theme-light-1440.png')
    console.log(`✓ 深浅主题切换通过 (${themeCheck.lightBg} vs ${themeCheck.darkBg})`)

    // 2. C17 真实 Chromium IME 组合输入：组合态 Escape 不误触发快捷键，提交后文字写入且保持焦点
    const beforeIme = await evalJs<string>(`
      (() => {
        const pm = document.querySelector('.ProseMirror');
        pm.focus();
        const r = document.createRange();
        r.selectNodeContents(pm.firstChild || pm);
        r.collapse(true);
        const s = window.getSelection();
        s.removeAllRanges();
        s.addRange(r);
        return pm.textContent || '';
      })()
    `)
    await call('Input.imeSetComposition', { text: 'siyin', selectionStart: 5, selectionEnd: 5 })
    await wait(80)
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', keyCode: 27 })
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', keyCode: 27 })
    await wait(80)
    const dialogDuringIme = await evalJs<boolean>(`!!document.querySelector('dialog[open]')`)
    assert.equal(dialogDuringIme, false, 'IME composition Escape unexpectedly opened/changed dialog')
    await call('Input.insertText', { text: '【试输】' })
    await wait(120)
    const afterIme = await evalJs<{ text: string; focused: boolean }>(`
      ({ text: document.querySelector('.ProseMirror')?.textContent || '', focused: !!document.activeElement?.closest('.ProseMirror') })
    `)
    assert(afterIme.text.includes('【试输】') && afterIme.text !== beforeIme, 'IME text commit failed')
    assert(afterIme.focused, 'Focus left ProseMirror after IME commit')
    console.log('✓ C17 真实 Chromium IME 组合输入与焦点保持通过')

    // 3. 反向选区（anchor > head）打开对读并 Escape 返回恢复
    const backwardCheck = await evalJs<{ beforeAnchor: number; beforeFocus: number; opened: boolean }>(`
      (async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const pm = document.querySelector('.ProseMirror');
        const p = pm.querySelector('p');
        const textNode = p.firstChild;
        const len = textNode?.textContent?.length || 0;
        const s = window.getSelection();
        s.setBaseAndExtent(textNode, Math.min(len, 10), textNode, Math.min(len, 4));
        document.dispatchEvent(new Event('selectionchange'));
        await wait(60);
        const beforeAnchor = s.anchorOffset;
        const beforeFocus = s.focusOffset;
        const btn = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').trim() === '查本书');
        btn?.click();
        await wait(180);
        return { beforeAnchor, beforeFocus, opened: !!document.querySelector('.reading-sheet') };
      })()
    `)
    assert(backwardCheck.opened && backwardCheck.beforeAnchor > backwardCheck.beforeFocus, `Backward setup failed: ${JSON.stringify(backwardCheck)}`)
    // Close ReadingSheet via Escape: in native dialog, dispatch cancel event or Escape keydown targeting dialog
    const escaped = await evalJs<boolean>(`
      (() => {
        const dlg = document.querySelector('dialog[open]');
        if (!dlg) return false;
        const ev = new Event('cancel', { bubbles: false, cancelable: true });
        dlg.dispatchEvent(ev);
        return true;
      })()
    `)
    assert(escaped, 'Dialog cancel event not dispatched')
    await wait(200)
    const restoredSel = await evalJs<{ anchor: number; focus: number; focused: boolean; closed: boolean }>(`
      (() => {
        const s = window.getSelection();
        return {
          anchor: s.anchorOffset,
          focus: s.focusOffset,
          focused: !!document.activeElement?.closest('.ProseMirror'),
          closed: !document.querySelector('.reading-sheet'),
        };
      })()
    `)
    assert(restoredSel.closed, 'Reading sheet did not close on Escape')
    assert(restoredSel.focused, 'Editor did not regain focus after closing reading sheet')
    assert(restoredSel.anchor > restoredSel.focus, `Backward selection direction was lost: ${JSON.stringify(restoredSel)}`)
    console.log(`✓ 反向选区方向恢复通过 (${restoredSel.anchor} -> ${restoredSel.focus})`)

    // 4. 三档视口 (418 / 1108 / 1440) + 预览隔离 + C16 撤销 + M5 角色试词全流程
    const openSearch = async (query: string) => {
      await evalJs(`
        (async () => {
          const wait = ms => new Promise(r => setTimeout(r, ms));
          if (!document.querySelector('.reading-sheet')) {
            Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').trim() === '查本书')?.click();
            await wait(150);
          }
          const input = document.querySelector('.reading-sheet input[aria-label="查本书"]');
          if (input) {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
            setter.call(input, ${JSON.stringify(query)});
            input.dispatchEvent(new Event('input', { bubbles: true }));
            await wait(50);
            input.form.requestSubmit();
            await wait(180);
          }
        })()
      `)
    }
    await openSearch('林风')
    for (const [w, h] of [
      [418, 860],
      [1108, 820],
      [1440, 900],
    ] as const) {
      await setViewport(w, h)
      const overflow = await evalJs<boolean>(
        `document.documentElement.scrollWidth > window.innerWidth + 1`,
      )
      assert.equal(overflow, false, `Horizontal overflow at ${w}px`)
      await screenshot(`reading-${w}.png`)
    }
    console.log('✓ 三档视口 (418 / 1108 / 1440) 无水平溢出并通过截图检查')

    // 进入候选页，验证预览隔离 + M5 角色试词两步丢弃 + 局部应用 + C16 撤销
    const formalBefore = await evalJs<string>(`document.querySelector('.ProseMirror')?.textContent || ''`)
    const trialOutcome = await evalJs<{
      isolated: boolean
      roleShown: boolean
      trialsSeparate: boolean
      excerptPlaced: boolean
      discardConfirmShown: boolean
      appliedOk: boolean
      undoneOk: boolean
      formalRestored: boolean
    }>(`
      (async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const editBtn = Array.from(document.querySelectorAll('.reading-sheet button')).find(b => (b.textContent || '').trim() === '只改这一处');
        editBtn?.click();
        await wait(150);
        const origTextarea = document.querySelector('.reading-sheet textarea');
        const originalText = origTextarea.value;
        const setVal = (el, val) => {
          const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, val);
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        setVal(origTextarea, originalText + '【隔离试改】');
        await wait(100);
        const isolated = (document.querySelector('.ProseMirror')?.textContent || '') === ${JSON.stringify(formalBefore)};

        // M5 角色试词
        const details = document.querySelector('.reading-sheet details');
        const trialDetails = Array.from(document.querySelectorAll('.reading-sheet details')).find(d => d.textContent.includes('角色试词'));
        if (trialDetails) trialDetails.open = true;
        await wait(80);
        const sel = document.querySelector('.reading-sheet select[aria-label="关联人物卡"]');
        let roleShown = false;
        if (sel && sel.options.length > 1) {
          sel.value = sel.options[1].value;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          await wait(80);
          const cb = trialDetails.querySelector('input[type="checkbox"]');
          if (cb) { cb.click(); await wait(80); }
          roleShown = !!document.querySelector('[aria-label="角色截至本章知情"]');
        }
        const trialBox = document.querySelector('.reading-sheet textarea[aria-label="试词"]');
        setVal(trialBox, '风停了，他低声道。');
        await wait(60);
        trialBox.setSelectionRange(0, 4);
        Array.from(document.querySelectorAll('.reading-sheet button')).find(b => (b.textContent || '').trim() === '选中部分放入候选')?.click();
        await wait(80);
        const excerptPlaced = origTextarea.value === '风停了，';
        Array.from(document.querySelectorAll('.reading-sheet button')).find(b => (b.textContent || '').trim() === '撤销摘录')?.click();
        await wait(60);
        Array.from(document.querySelectorAll('.reading-sheet button')).find(b => (b.textContent || '').trim() === '丢弃未保存的试词')?.click();
        await wait(60);
        const discardConfirmShown = !!Array.from(document.querySelectorAll('.reading-sheet button')).find(b => (b.textContent || '').trim() === '确认丢弃');

        // 换到另一条命中、再回来。试词按选段保留，知情范围始终重新请求。
        const button = name => Array.from(document.querySelectorAll('.reading-sheet button')).find(b => b.textContent.trim() === name);
        const pick = index => Array.from(document.querySelectorAll('.reading-sheet article button'))[index]?.click();
        const trial = () => document.querySelector('.reading-sheet textarea[aria-label="试词"]');
        const role = () => document.querySelector('.reading-sheet select[aria-label="关联人物卡"]');
        button('返回对读')?.click();
        await wait(60);
        pick(1);
        await wait(80);
        const fresh = trial()?.value === '' && !role()?.value && !button('确认丢弃');
        if (trial()) setVal(trial(), '别处的试词。');
        await wait(60);
        button('返回对读')?.click();
        await wait(60);
        pick(0);
        await wait(80);
        const trialsSeparate = fresh && trial()?.value === '风停了，他低声道。' &&
          !!role()?.value && !document.querySelector('[aria-label="角色截至本章知情"]') &&
          !button('确认丢弃') && document.querySelector('.reading-sheet textarea')?.value === originalText + '【隔离试改】';

        // C16 应用 + 撤销
        const applyBtn = Array.from(document.querySelectorAll('.reading-sheet button')).find(b => (b.textContent || '').includes('应用到「'));
        applyBtn?.click();
        await wait(180);
        const appliedOk = (document.querySelector('.ProseMirror')?.textContent || '').includes('【隔离试改】');
        const undoBtn = Array.from(document.querySelectorAll('.reading-sheet button')).find(b => (b.textContent || '').trim() === '撤销本次应用');
        undoBtn?.click();
        await wait(180);
        const formalAfterUndo = document.querySelector('.ProseMirror')?.textContent || '';
        const undoneOk = !formalAfterUndo.includes('【隔离试改】');
        const formalRestored = formalAfterUndo === ${JSON.stringify(formalBefore)};
        return { isolated, roleShown, trialsSeparate, excerptPlaced, discardConfirmShown, appliedOk, undoneOk, formalRestored };
      })()
    `)
    await screenshot('trial-and-undo-1440.png')
    assert(trialOutcome.isolated, 'Formal text changed while editing isolated candidate draft')
    assert(trialOutcome.roleShown, 'M5 read-only role knowledge snapshot did not render')
    assert(trialOutcome.trialsSeparate, '切换选段后试词、角色、核对结果或丢弃确认混入其他原句')
    assert(trialOutcome.excerptPlaced, 'M5 trial excerpt was not placed into candidate')
    assert(trialOutcome.discardConfirmShown, 'M5 discard confirmation step did not appear')
    assert(trialOutcome.appliedOk, 'ReadingSheet apply did not update chapter text')
    assert(trialOutcome.undoneOk && trialOutcome.formalRestored, `C16 undo did not restore exact text: ${JSON.stringify(trialOutcome)}`)
    console.log('✓ 预览隔离、M5 角色试词（关联/知情/跨选段保留与隔离/摘录/撤销/两步丢弃）与 C16 局部撤销全部通过')

    // 5. C19 双击（detail: 2）与重复按键拦截
    const c19Check = await evalJs<{ dblClickBlocked: boolean; repeatKeyBlocked: boolean }>(`
      (async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const formalStart = document.querySelector('.ProseMirror')?.textContent || '';
        const backBtn = Array.from(document.querySelectorAll('.reading-sheet button')).find(b => (b.textContent || '').trim() === '返回对读');
        backBtn?.click();
        await wait(80);
        // 若仍在候选页（因刚才 locked），重搜回到列表页
        if (document.querySelector('.reading-sheet textarea')) {
          const researchBtn = Array.from(document.querySelectorAll('.reading-sheet button')).find(b => (b.textContent || '').trim() === '重新核对');
          researchBtn?.click();
          await wait(120);
        }
        const firstChoose = Array.from(document.querySelectorAll('.reading-sheet button')).find(b => (b.textContent || '').trim() === '只改这一处');
        // 派发 detail: 2 双击事件，应被 Dialog.onClickCapture 拦截，不进入候选页
        firstChoose?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }));
        await wait(80);
        const dblClickBlocked = !document.querySelector('.reading-sheet textarea');

        // 正常进入候选页并改写候选，派发 repeat: true 的 Enter keydown 到应用按钮
        firstChoose?.click();
        await wait(120);
        const ta = document.querySelector('.reading-sheet textarea');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, ta.value + '【连按】');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(80);
        const applyBtn = Array.from(document.querySelectorAll('.reading-sheet button')).find(b => (b.textContent || '').includes('应用到「'));
        if (!applyBtn || applyBtn.disabled) throw Error('没有可应用的候选');
        // Untrusted keydown never produces a real click, so assert default prevention too.
        const key = (el, options) => el.dispatchEvent(new KeyboardEvent('keydown',
          { key:'Enter', bubbles:true, cancelable:true, ...options }));
        const guarded = [{repeat:true},{isComposing:true},{keyCode:229},{key:' ',repeat:true}]
          .every(options => !key(applyBtn, options));
        const inputKeepsIme = key(ta,{isComposing:true});
        await wait(80);
        const repeatKeyBlocked = guarded && inputKeepsIme && key(applyBtn,{}) &&
          (document.querySelector('.ProseMirror')?.textContent || '') === formalStart;
        return { dblClickBlocked, repeatKeyBlocked };
      })()
    `)
    assert(c19Check.dblClickBlocked, 'C19 double-click (detail: 2) was not blocked by Dialog')
    assert(c19Check.repeatKeyBlocked, 'C19 repeat keydown triggered apply')
    console.log('✓ C19 双击与按键重复拦截通过')

    const inspectRecovery = await evalJs<boolean>(`
      (async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms))
        const buttons = label => Array.from(document.querySelectorAll('.reading-sheet button'))
          .find(b => b.textContent.trim().includes(label))
        const prose = () => document.querySelector('.ProseMirror')?.textContent
        const before = prose()
        buttons('应用到「')?.click()
        await wait(180)
        const applied = prose()
        if (!applied.includes('【连按】')) return false
        buttons('返回写作')?.click()
        await wait(100)
        Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim()==='查本书')?.click()
        await wait(250)
        buttons('核对各章最近应用')?.click()
        await wait(120)
        buttons('」这次改动')?.click()
        await wait(120)
        if (!document.querySelector('[aria-label="撤销前对照"]')?.textContent.includes('【连按】') ||
            prose() !== applied) return false
        buttons('保留现稿')?.click()
        await wait(80)
        if (document.querySelector('[aria-label="撤销前对照"]') || prose() !== applied) return false
        buttons('核对各章最近应用')?.click()
        await wait(120)
        buttons('」这次改动')?.click()
        await wait(120)
        buttons('」这次应用')?.click()
        await wait(200)
        return prose() === before && !buttons('」这次应用')
      })()
    `)
    assert(inspectRecovery, '重新打开对读后核对、保留或撤销最近一次应用失败')
    console.log('✓ 关闭对读后按操作编号核对、保留与撤销通过')

    // 6. 约 12,000 汉字长章与分页（上一页 / 下一页）实测
    const injected = await evalJs<number>(`
      (() => {
        const filler = '风雪掠过青云断桥下的石阶，灯火在冰层映出微弱的冷光，檐角铁马轻响，远山暮钟沉沉荡开，他袖中指尖微顿，终究没有再问半句。';
        const paras = Array.from({ length: 130 }, (_, i) => '第' + (i + 1) + '节：长章私印。' + filler + filler);
        paras.push('江心浮标。'.repeat(2000) + '最末一处江心浮标。');
        const body = paras.join('\\n\\n');
        const text = '---\\nid: ch-005\\ntitle: 长章分页压测\\norder: 5\\n---\\n' + body + '\\n';
        localStorage.setItem('novelcraft:preview:6:novel:ch-005', JSON.stringify({
          text,
          title: '长章分页压测',
          beat: '压测',
          dismissed: [],
        }));
        return paras.join('').length;
      })()
    `)
    assert(injected >= 12000, `Expected >= 12000 chars, got ${injected}`)
    await call('Page.navigate', { url })
    for (let i = 0; i < 60; i++) {
      if (await evalJs<boolean>(`!!document.querySelector('.ProseMirror')`)) break
      await wait(100)
    }
    const pageStart = Date.now()
    const pagination = await evalJs<{
      firstHeader: string
      firstCount: number
      secondHeader: string
      secondCount: number
      backHeader: string
      backCount: number
    }>(`
      (async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').trim() === '查本书')?.click();
        await wait(180);
        const input = document.querySelector('.reading-sheet input[aria-label="查本书"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '长章私印');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(50);
        input.form.requestSubmit();
        await wait(300);
        const summary = () => Array.from(document.querySelectorAll('.reading-sheet small')).find(el => (el.textContent || '').includes('「长章私印」'))?.textContent || '';
        const count = () => Array.from(document.querySelectorAll('.reading-sheet button')).filter(b => (b.textContent || '').trim() === '只改这一处').length;
        const firstHeader = summary();
        const firstCount = count();
        Array.from(document.querySelectorAll('.reading-sheet button')).find(b => (b.textContent || '').trim() === '下一页')?.click();
        await wait(250);
        const secondHeader = summary();
        const secondCount = count();
        Array.from(document.querySelectorAll('.reading-sheet button')).find(b => (b.textContent || '').trim() === '上一页')?.click();
        await wait(250);
        const backHeader = summary();
        const backCount = count();
        return { firstHeader, firstCount, secondHeader, secondCount, backHeader, backCount };
      })()
    `)
    const pageElapsed = Date.now() - pageStart
    await screenshot('pagination-1440.png')
    assert(pagination.firstHeader.includes('共 130 处') && pagination.firstCount === 100, `Page 1 mismatch: ${JSON.stringify(pagination)}`)
    assert(pagination.secondHeader.includes('第 101–130 处') && pagination.secondCount === 30, `Page 2 mismatch: ${JSON.stringify(pagination)}`)
    assert(pagination.backHeader.includes('第 1–100 处') && pagination.backCount === 100, `Back to page 1 mismatch: ${JSON.stringify(pagination)}`)
    console.log(`✓ 长章（${injected} 字符）跨页查询与上下翻页通过，总耗时 ${pageElapsed} ms`)

    await openSearch('江心浮标')
    const lastPage = await evalJs<boolean>(`
      (async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms))
        const field = () => document.querySelector('input[aria-label="对读页码"]')
        const button = label => Array.from(document.querySelectorAll('.reading-pages button')).find(b=>b.textContent.trim()===label)
        const goto = async value => {
          const input = field()
          if (!input) return
          input.value = value
          input.form.requestSubmit()
          await wait(210)
        }
        if (field()?.value !== '1') return false
        await goto('22')
        if (!document.querySelector('.reading-sheet')?.textContent.includes('请填写 1 至 21')) return false
        await goto('２０')
        if (!document.querySelector('.reading-sheet')?.textContent.includes('第 1901–2000 处')) return false
        button('末页')?.click()
        await wait(210)
        const sheet = document.querySelector('.reading-sheet')
        return field()?.value === '21' && sheet?.textContent.includes('共 2001 处原文（第 2001 处）') &&
          sheet.querySelectorAll('article').length === 1 &&
          sheet.querySelector('article p')?.textContent === '最末一处江心浮标。'
      })()
    `)
    assert(lastPage, '超长检索末页、页码校验或全角页码失败')
    await setViewport(418, 860)
    await screenshot('last-page-418.png')
    await setViewport(1440, 900)
    console.log('✓ 跨越原两千处上限，直达第 21 页，完整保留第 2001 处')
    // 7. 学术考据预设全链路验证（康德多版本原典 + 钙钛矿实验数据 + MathML 公式）
    const academicCheck = await evalJs<{
      switched: boolean
      mathCount: number
    }>(`
      (async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        // 关闭对读弹窗
        document.querySelector('dialog header button')?.click();
        await wait(120);
        // 打开左侧书名菜单（.shelf-title-btn），切换到「学术 · 原典与模拟」
        const bookBtn = document.querySelector('.shelf-title-btn') || Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').includes('青云问道'));
        bookBtn?.click();
        await wait(200);
        const scholarItem = Array.from(document.querySelectorAll('button, [role="menuitem"], li')).find(el => (el.textContent || '').includes('原典与模拟'));
        scholarItem?.click();
        await wait(450);
        const switched = (document.body.textContent || '').includes('康德') || (document.body.textContent || '').includes('钙钛矿') || (document.body.textContent || '').includes('先验');
        Array.from(document.querySelectorAll('button.shelf-row')).find(b=>b.innerText.includes('钙钛矿'))?.click()
        await wait(400)
        const mathCount = document.querySelectorAll('.ProseMirror math').length
        return {switched, mathCount}
      })()
    `)
    assert(academicCheck.switched && academicCheck.mathCount > 0, '未打开实验章或未渲染 MathML')
    await screenshot('academic-math.png')
    const hits = await evalJs<number>(`
      (async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        let academicSearchHits = 0;
        const readBtn = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').trim() === '查本书');
        if (readBtn) {
          readBtn.click();
          await wait(180);
          const inp = document.querySelector('.reading-sheet input[aria-label="查本书"]');
          if (inp) {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, '带隙');
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            await wait(50);
            inp.form.requestSubmit();
            await wait(220);
            academicSearchHits = Array.from(document.querySelectorAll('.reading-sheet button')).filter(b => (b.textContent || '').trim() === '只改这一处').length;
          }
        }
        return academicSearchHits
      })()
    `)
    assert(hits > 0, '学术预设「带隙」无对读命中')
    await screenshot('academic-search.png')
    const caution = await evalJs<string>(`
      (async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms))
        Array.from(document.querySelectorAll('.reading-sheet button')).find(b=>b.textContent.trim()==='只改这一处').click()
        await wait(130)
        const input = document.querySelector('.reading-sheet label textarea')
        const edit = Array.from(document.querySelectorAll('.reading-side button')).find(b=>b.textContent==='编辑候选')
        if (!edit || input.getClientRects().length) throw Error('考据预览默认应为排版稿')
        edit.click()
        await wait(100)
        if (document.activeElement !== input) throw Error('未能切入候选原码编辑')
        const changed = input.value.replace('1.42 eV','1.52 eV').replace('[@eg-300k]','[@eg-400k]').replace('$E_g$','$E_b$')
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,changed)
        input.dispatchEvent(new Event('input',{bubbles:true}))
        await wait(130)
        edit.click()
        await wait(80)
        if (input.getClientRects().length || input.value !== changed) throw Error('收起编辑时丢失候选')
        return document.querySelector('[aria-label="考据变动提醒"]')?.textContent || ''
      })()
    `)
    assert(caution.includes('引文标记、公式、数值或单位'), '未提示候选稿中的引文、公式、计量变化')
    await evalJs("document.querySelector('.research-changes summary')?.click()")
    await wait(120)
    await screenshot('academic-caution.png')
    await setViewport(418, 860)
    assert(await evalJs<boolean>(`
      Array.from(document.querySelectorAll('dialog[open],.reading-sheet,.research-changes,.research-item'))
        .every(el => el.scrollWidth <= el.clientWidth + 1)
    `),'窄屏考据对照溢出')
    await screenshot('academic-changes-418.png')
    await evalJs("document.querySelector('.reading-comparison button[aria-pressed]').click()")
    await wait(100)
    assert(await evalJs<boolean>(`
      Array.from(document.querySelectorAll('dialog[open],.reading-side,.research-pair,.research-item'))
        .every(el => el.scrollWidth <= el.clientWidth + 1)
    `),'窄屏原码核对溢出')
    await evalJs("document.querySelector('.reading-comparison button[aria-pressed]').click()")
    await wait(100)
    await setViewport(1440, 900)
    const restoreResearch = await evalJs<boolean>(`
      (async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms))
        const before = document.querySelector('.ProseMirror')?.textContent
        const input = document.querySelector('.reading-sheet label textarea')
        const proposed = input.value
        const group = label => document.querySelector('.research-item[aria-label="' + label + '"]')
        const compare = document.querySelector('.reading-comparison')
        const original = compare.querySelector('.original p')
        const candidate = compare.querySelector('.candidate p')
        if (compare.innerText.includes('[@') || compare.innerText.includes('$E_') ||
            !original.querySelector('del .reading-quantity') || !candidate.querySelector('ins .reading-quantity') ||
            original.textContent.includes('1.52') || candidate.textContent.includes('1.42') ||
            !group('引文标记')?.textContent.includes('〔eg-300k〕') ||
            group('公式')?.querySelectorAll('math msub').length !== 2 ||
            !group('数值或单位')?.textContent.includes('1.52 eV')) return false
        const mode=compare.querySelector('[aria-pressed]')
        mode.click()
        await wait(80)
        if (!original.textContent.includes('[@eg-300k]') || candidate.textContent!==proposed ||
            !group('公式')?.textContent.includes('$E_b$') || input.value!==proposed) return false
        mode.click()
        await wait(80)
        if (!candidate.querySelector('math msub') || input.value!==proposed) return false
        const drafts = [proposed]
        for (const [label,from,to] of [['公式','$E_b$','$E_g$'],['数值或单位','1.52 eV','1.42 eV'],['引文标记','[@eg-400k]','[@eg-300k]']]) {
          group(label)?.querySelector('button')?.click()
          await wait(70)
          drafts.push(drafts[drafts.length - 1].replace(from,to))
          if (input.value !== drafts[drafts.length - 1] || group(label)) return false
        }
        if (document.querySelector('.research-changes')) return false
        for (let i = 2; i >= 0; i--) {
          Array.from(document.querySelectorAll('.reading-sheet button')).find(b => b.textContent.trim() === '撤销还原')?.click()
          await wait(70)
          if (input.value !== drafts[i]) return false
        }
        return input.value === proposed && document.querySelector('.ProseMirror')?.textContent === before
      })()
    `)
    assert(restoreResearch, '逐项还原考据或连续撤销改变了原稿、错改了其他内容')
    console.log('✓ 对读 MathML、引文与量值分行排版、原码往返、三项还原、逐步撤销和窄屏对照通过')
    await evalJs(`Array.from(document.querySelectorAll('.reading-sheet button')).find(b=>b.textContent.trim()==='清除手改').click()`)
    await wait(120)
    assert(await evalJs<boolean>(`!document.querySelector('[aria-label="考据变动提醒"]')`), '候选恢复后提醒没有消失')
    const preview = await evalJs<boolean>(`
      (async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms))
        document.querySelector('dialog header button')?.click()
        await wait(150)
        const dataBtn = Array.from(document.querySelectorAll('button')).find(b =>
          (b.title || b.getAttribute('aria-label') || '').includes('实验数据'))
        dataBtn?.click()
        await wait(350)
        const row = document.querySelector('.data-usage-row.is-drifted')
        if (!row?.innerText.includes('1.42 eV')) return false
        const toggle = row.querySelector('button[aria-expanded]')
        toggle?.click()
        await wait(120)
        const panel = row.querySelector('.data-change-preview')
        if (panel?.querySelector('del')?.textContent !== '1.42 eV' ||
            panel?.querySelector('ins')?.textContent !== '1.38 eV') return false
        toggle.click()
        await wait(100)
        if (document.querySelector('.data-change-preview') || !row.isConnected) return false
        toggle.click()
        await wait(100)
        return !!row.querySelector('.data-change-preview')
      })()
    `)
    assert(preview, '学术数值预览、来源或保留原文失败')
    await screenshot('academic-workbench-1440.png')
    await setViewport(418, 900)
    assert(await evalJs<boolean>(`document.documentElement.scrollWidth <= innerWidth &&
      document.querySelector('.data-change-preview button').getBoundingClientRect().right <= innerWidth`),
      '窄屏数值修改操作超出可视区')
    await screenshot('academic-preview-418.png')
    await evalJs(`document.querySelector('.data-change-preview button').click()`)
    await wait(350)
    assert(await evalJs<boolean>(`!document.querySelector('.data-usage-row.is-drifted') &&
      [...document.querySelectorAll('.data-usage-row')].some(row => row.innerText.includes('已对齐 1.38 eV'))`),
      '确认后引用未对齐')
    await screenshot('academic-updated.png')
    console.log('✓ 学术预设通过', { math: academicCheck.mathCount, hits, preview, updated: true })

    // 8. 中文输入法（IME）组词边界验证（正文编辑器、对读弹窗、引文编辑浮层）
    await setViewport(1440, 900)
    await wait(150)
    const imeEditorAndDialog = await evalJs<{
      editorSafe: boolean
      dialogKeptOnImeEsc: boolean
    }>(`
      (async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const makeImeKey = (key) => {
          const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
          Object.defineProperty(ev, 'keyCode', { value: 229 });
          Object.defineProperty(ev, 'which', { value: 229 });
          Object.defineProperty(ev, 'isComposing', { value: true });
          return ev;
        };

        // 返回钙钛矿章节
        Array.from(document.querySelectorAll('button.shelf-row')).find(b => b.innerText.includes('钙钛矿'))?.click();
        await wait(350);

        // (a) 正文编辑器组词态 Escape 不应误触发专注模式切换或正文丢失
        const pm = document.querySelector('.ProseMirror');
        const beforeText = pm?.textContent || '';
        const beforeZen = !!document.querySelector('.leave-zen');
        pm?.focus();
        pm?.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: 'zhong' }));
        pm?.dispatchEvent(makeImeKey('Escape'));
        pm?.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '中' }));
        await wait(100);
        const editorSafe = (pm?.textContent || '') === beforeText && !!document.querySelector('.leave-zen') === beforeZen;

        // (b) 对读弹窗组词态 Escape 不应关闭弹窗
        const readBtn = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').trim() === '查本书');
        readBtn?.click();
        await wait(200);
        const dlgInput = document.querySelector('.reading-sheet input[aria-label="查本书"]');
        dlgInput?.focus();
        dlgInput?.dispatchEvent(makeImeKey('Escape'));
        await wait(100);
        const dialogKeptOnImeEsc = !!document.querySelector('dialog[open]');
        return { editorSafe, dialogKeptOnImeEsc };
      })()
    `)
    await call('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
      nativeVirtualKeyCode: 27,
    })
    await call('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
      nativeVirtualKeyCode: 27,
    })
    await wait(150)
    const dialogClosedOnRealEsc = await evalJs<boolean>(`!document.querySelector('dialog[open]')`)

    // (c) 引文编辑浮层页码输入框组词态 Enter / Escape 不应误提交或关闭，真实 Escape 才关闭
    const citeRect = await evalJs<{ x: number; y: number } | null>(`
      (() => {
        const citeWidget = document.querySelector('.ProseMirror [data-token-widget="cite"]');
        if (!citeWidget) return null;
        citeWidget.scrollIntoView({ block: 'center' });
        const r = citeWidget.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()
    `)
    assert(citeRect, 'No cite widget found in academic chapter')
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, x: citeRect.x, y: citeRect.y })
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, x: citeRect.x, y: citeRect.y })
    await wait(250)
    const imeCite = await evalJs<{
      citeFound: boolean
      citeKeptOnImeEnter: boolean
      citeKeptOnImeEsc: boolean
      citeClosedOnRealEsc: boolean
    }>(`
      (async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const makeImeKey = (key) => {
          const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
          Object.defineProperty(ev, 'keyCode', { value: 229 });
          Object.defineProperty(ev, 'which', { value: 229 });
          Object.defineProperty(ev, 'isComposing', { value: true });
          return ev;
        };
        const makeRealKey = (key) => new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        const pop = document.querySelector('[aria-label="编辑引用角标"]');
        const locInput = pop?.querySelector('input[type="text"]');
        if (!pop || !locInput) {
          return { citeFound: !!pop, citeKeptOnImeEnter: false, citeKeptOnImeEsc: false, citeClosedOnRealEsc: false };
        }
        locInput.focus();
        locInput.dispatchEvent(makeImeKey('Enter'));
        await wait(100);
        const citeKeptOnImeEnter = !!document.querySelector('[aria-label="编辑引用角标"]');
        locInput.dispatchEvent(makeImeKey('Escape'));
        await wait(100);
        const citeKeptOnImeEsc = !!document.querySelector('[aria-label="编辑引用角标"]');
        locInput.dispatchEvent(makeRealKey('Escape'));
        await wait(120);
        const citeClosedOnRealEsc = !document.querySelector('[aria-label="编辑引用角标"]');
        return { citeFound: true, citeKeptOnImeEnter, citeKeptOnImeEsc, citeClosedOnRealEsc };
      })()
    `)
    const imeCheck = { ...imeEditorAndDialog, dialogClosedOnRealEsc, ...imeCite }
    assert(imeCheck.editorSafe, `IME editor check failed: ${JSON.stringify(imeCheck)}`)
    assert(imeCheck.dialogKeptOnImeEsc && imeCheck.dialogClosedOnRealEsc, `IME dialog check failed: ${JSON.stringify(imeCheck)}`)
    assert(
      imeCheck.citeFound && imeCheck.citeKeptOnImeEnter && imeCheck.citeKeptOnImeEsc && imeCheck.citeClosedOnRealEsc,
      `IME citation popover check failed: ${JSON.stringify(imeCheck)}`,
    )
    console.log('✓ 中文输入法组词边界通过', imeCheck)

    // 9. 订阅工单回执即时入口 -> 改稿理由展示 -> 应用后已完成任务不再显示「核对候选稿」
    const subCheck = await evalJs<{
      openedPanel: boolean
      created: boolean
      simulatedReturn: boolean
      instantBanner: boolean
      hasReasonCard: boolean
      reasonText: string
      applied: boolean
      completedHasReviewBtn: boolean
      completedHasAdoptDetails: boolean
    }>(`
      (async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        // 切回小说示例「青云问道」
        const bookBtn = document.querySelector('.shelf-title-btn');
        bookBtn?.click();
        await wait(180);
        const novelItem = Array.from(document.querySelectorAll('button, [role="menuitem"], li'))
          .find(el => (el.textContent || '').includes('青云问道'));
        novelItem?.click();
        await wait(450);

        // 选中第一章第一段非空文字，触发选段浮条「助手协作」
        const firstP = Array.from(document.querySelectorAll('.ProseMirror p')).find(p => (p.textContent || '').trim().length >= 8 && !(p.textContent || '').includes('注：'));
        if (!firstP) return { openedPanel: false, created: false, simulatedReturn: false, instantBanner: false, hasReasonCard: false, reasonText: '', applied: false, completedHasReviewBtn: true, completedHasAdoptDetails: false };
        const walker = document.createTreeWalker(firstP, NodeFilter.SHOW_TEXT);
        const tn = walker.nextNode();
        if (!tn) return { openedPanel: false, created: false, simulatedReturn: false, instantBanner: false, hasReasonCard: false, reasonText: '', applied: false, completedHasReviewBtn: true, completedHasAdoptDetails: false };
        const textLen = Math.min(8, tn.nodeValue.length);
        const pm = document.querySelector('.ProseMirror');
        pm.focus();
        const range = document.createRange();
        range.setStart(tn, 0);
        range.setEnd(tn, textLen);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
        await wait(200);
        const assistBtn = Array.from(document.querySelectorAll('.selection-actions button')).find(b => (b.textContent || '').includes('助手协作'));
        assistBtn?.click();
        await wait(250);
        const openedPanel = !!document.querySelector('.assistant-pane');
        if (!openedPanel) return { openedPanel: false, created: false, simulatedReturn: false, instantBanner: false, hasReasonCard: false, reasonText: '', applied: false, completedHasReviewBtn: true, completedHasAdoptDetails: false };

        // 新建任务
        const reqInput = document.querySelector('.assistant-pane textarea[aria-label="改稿或考据要求"]');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(reqInput, '精简动作描写');
        reqInput.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(80);
        const createBtn = Array.from(document.querySelectorAll('.assistant-pane button')).find(b => (b.textContent || '').includes('创建模拟任务'));
        createBtn?.click();
        await wait(220);
        const created = (document.querySelector('.assistant-pane')?.textContent || '').includes('已创建任务');

        // 切到「本章任务」模拟回传
        const queueTab = Array.from(document.querySelectorAll('.assistant-pane [role="tab"]')).find(b => (b.textContent || '').includes('本章任务'));
        queueTab?.click();
        await wait(160);
        const queueButton = label => Array.from(document.querySelectorAll('.assistant-pane button'))
          .find(b => (b.textContent || '').trim() === label);
        const beforeWithdrawal = document.querySelector('.ProseMirror')?.textContent;
        queueButton('撤回任务')?.click();
        await wait(80);
        const confirmWithdrawal=queueButton('确认撤回');
        if (!confirmWithdrawal) throw Error('缺少撤回确认');
        if (confirmWithdrawal.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,detail:2})) ||
            confirmWithdrawal.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',repeat:true,bubbles:true,cancelable:true}))) {
          throw Error('撤回确认没有防止连按');
        }
        queueButton('继续保留')?.click();
        await wait(80);
        if (queueButton('确认撤回') || !queueButton('撤回任务')) throw Error('取消撤回后没有保留任务');
        queueButton('撤回任务')?.click();
        await wait(80);
        const simBtn = queueButton('模拟回传');
        simBtn?.click();
        await wait(200);
        const simulatedReturn = !!simBtn;
        if (queueButton('确认撤回') || !queueButton('撤回任务') ||
            document.querySelector('.ProseMirror')?.textContent !== beforeWithdrawal) {
          throw Error('旧撤回确认未随新回执失效，或原稿已变化');
        }

        // 切回「新建任务」，验证即时收到候选提示、无冗余口令框、且「查看工单全文」真正展开
        const composeTab = Array.from(document.querySelectorAll('.assistant-pane [role="tab"]')).find(b => (b.textContent || '').includes('新建任务'));
        composeTab?.click();
        await wait(180);
        const paneEl = document.querySelector('.assistant-pane');
        const paneText = paneEl?.textContent || '';
        const instantBanner = paneText.includes('候选已收到，原文未改');
        const hasRedundantCmdOnPending = !!paneEl?.querySelector('.assistant-cmd-box');
        const viewRawBtn = Array.from(document.querySelectorAll('.assistant-pane button')).find(b => (b.textContent || '').trim() === '查看工单全文');
        viewRawBtn?.click();
        await wait(80);
        const ticket = paneEl?.querySelector('textarea[aria-label="手工工单全文"]');
        const draft = paneEl?.querySelector('textarea[aria-label="改稿或考据要求"]');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(draft, '下一份要求');
        draft.dispatchEvent(new Event('input',{bubbles:true}));
        await wait(100);
        const rawTicketExpanded = !!ticket?.value.includes('精简动作描写') &&
          !ticket.value.includes('下一份要求') &&
          paneEl.querySelector('textarea[aria-label="任务预览"]')?.value.includes('下一份要求');
        const reviewNowBtn = Array.from(document.querySelectorAll('.assistant-pane button')).find(b => (b.textContent || '').trim() === '核对这份候选');
        reviewNowBtn?.click();
        await wait(280);

        const reasonEl = document.querySelector('.reading-sheet [aria-label="改稿理由"]');
        const hasReasonCard = !!reasonEl;
        const reasonText = (reasonEl?.textContent || '').trim();
        const reasonLiCount = reasonEl ? reasonEl.querySelectorAll('li').length : 0;
        const dupCount = reasonText.split('模拟订阅助手乱序回传').length - 1;
        return {
          openedPanel,
          created,
          simulatedReturn,
          instantBanner,
          hasReasonCard,
          reasonText: reasonText + '|li=' + reasonLiCount + '|dup=' + dupCount + '|cmd=' + hasRedundantCmdOnPending + '|raw=' + rawTicketExpanded,
          applied: false,
          completedHasReviewBtn: true,
          completedHasAdoptDetails: false,
        };
      })()
    `)
    await screenshot('subscription-review-reason.png')
    const subFinish = await evalJs<{
      applied: boolean
      completedHasReviewBtn: boolean
      completedHasAdoptDetails: boolean
    }>(`
      (async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const applyBtn = Array.from(document.querySelectorAll('.reading-sheet button')).find(b => (b.textContent || '').includes('应用到「'));
        applyBtn?.click();
        await wait(220);
        const applied = (document.querySelector('.reading-sheet')?.textContent || '').includes('已应用');
        document.querySelector('dialog[open] header button')?.click();
        await wait(150);

        // 通过「更多操作」重新打开本章改稿任务队列
        const moreBtn = document.querySelector('button.chapter-more');
        moreBtn?.click();
        await wait(150);
        const taskItem = Array.from(document.querySelectorAll('[role="menu"] button')).find(b => (b.textContent || '').includes('本章改稿任务'));
        taskItem?.click();
        await wait(220);
        const card = document.querySelector('.task-card.status-completed');
        const completedHasReviewBtn = card ? Array.from(card.querySelectorAll('button')).some(b => (b.textContent || '').includes('核对候选稿')) : true;
        const completedHasAdoptDetails = card ? (card.textContent || '').includes('查看原候选') : false;
        return { applied, completedHasReviewBtn, completedHasAdoptDetails };
      })()
    `)
    assert(
      subCheck.openedPanel &&
        subCheck.created &&
        subCheck.simulatedReturn &&
        subCheck.instantBanner &&
        subCheck.hasReasonCard &&
        subCheck.reasonText.includes('模拟订阅助手') &&
        subCheck.reasonText.includes('|li=0|dup=1|cmd=false|raw=true'),
      `Subscription review reason check failed: ${JSON.stringify(subCheck)}`,
    )
    assert(
      subFinish.applied && !subFinish.completedHasReviewBtn && subFinish.completedHasAdoptDetails,
      `Subscription completed card check failed: ${JSON.stringify(subFinish)}`,
    )
    console.log('✓ 订阅回执即时入口、旧撤回确认失效、工单冻结、改稿理由与应用后队列去重通过')

    await verifyWebviewHistory()
    console.log(`\nALL CDP CHECKS PASSED. Screenshots saved in ${OUT_DIR}`)
  } finally {
    cdp?.close()
    chrome.kill()
    server.stop(true)
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true })
    } catch {}
  }
}

run().catch((err) => {
  console.error('CDP verification failed:', err)
  process.exit(1)
})
