import path from 'node:path'
import { readFileSync, writeFileSync, mkdirSync, createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import type { Readable } from 'node:stream'
import { createRequire } from 'node:module'
import { readPlan } from './plan.mts'
const root = path.resolve(import.meta.dir, '../..')
const file = (s: string) => path.join(root, s)
const read = (s: string) => readFileSync(file(s),'utf8').replace(/^\uFEFF/, '')
const plan = 'docs/31-executable-master-plan'
const method = 'docs/30-intent-and-methodology.md'
const index = plan + '.html'
const dest = file('output/plan')
mkdirSync(dest, {recursive:true})
const [title, meta, intro, ...rest] = read(plan + '.md').trim().split(/\r?\n\r?\n/)
if (!title.startsWith('# 墨枢') || !meta.includes('T2') || !intro.startsWith('下一版')) throw Error('请核对第 31 号文档结构')
const names = ['决策取舍','审阅示例','纸面与考据','改稿与授权','双通道','施工计划','逐文件任务','发布关卡','轨迹实验','复验说明']
let count = 0
const anchors: string[] = []
const body = Bun.markdown.html(rest.join('\n\n')).replace(/<h2>(\d+)　/g, (_, n:string)=>{
  count++
  if (Number(n) !== count) throw Error('章节顺序已改变')
  anchors.push('<a href="#sec'+n+'" class="'+(['01','06','08'].includes(n)?'mobile':'')+'"><i>'+n+'</i>'+names[count-1]+'</a>')
  return '<h2 id="sec'+n+'">'+n+'　'
})
if (count !== names.length) throw Error('请更新目录')
const appendix = Bun.markdown.html(read(method).replace(/^# [^\n]*\n/,'').replace('(31-executable-master-plan.md)','(#top)'))
const res = await Bun.build({ entrypoints: [file('scripts/t2/demo.mts')], target: 'browser', format: 'iife', minify: true })
if (!res.success || res.outputs.length !== 1) throw Error('演练页编译失败')
const js = await res.outputs[0].text()
const page = read('scripts/t2/page.html').replace('@@NAV@@',()=>anchors.join('')).replace('@@INTRO@@',()=>intro)
  .replace('@@BODY@@',()=>body).replace('@@BASIS@@',()=>appendix).replace('@@JS@@',()=>js)
if (page.includes('@@') || /(?:src|href)="(?!#)/i.test(page)) throw Error('离线页不允许外部资源')
writeFileSync(file(index),page,'utf8')
const require = createRequire(import.meta.url)
type Writer = {addFile(src:string, name:string):void; outputStream:Readable; end():void}
const { ZipFile } = require('yazl') as { ZipFile: new () => Writer }
const zip = new ZipFile()
const manifest = path.join(dest,'plan.json')
writeFileSync(manifest, JSON.stringify(readPlan(), null, 2)+'\n', 'utf8')
zip.addFile(manifest,'NovelCraft-Unified-T2/plan.json')
const items = [index, plan+'.md', method, ...['plan.mts','review.mts','intent.mts','score.mts','check.mts','r2-cases.json','pause-cases.json'].map(f=>'scripts/t2/'+f)]
for(const name of items) zip.addFile(file(name),'NovelCraft-Unified-T2/'+name)
zip.addFile(file('scripts/t2/README.md'),'NovelCraft-Unified-T2/README.md')
const writing = pipeline(zip.outputStream,createWriteStream(path.join(dest,'NovelCraft-Unified-T2.zip')))
zip.end()
await writing
console.log('离线网页和 T2 包已生成。')
