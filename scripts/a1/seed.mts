import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {newAuthorDefaults,isAuthorProfile} from '../../packages/shared/authorProfile'
import {chapterFromText,EvidenceIndex,planEvidenceAudit} from '../../packages/core/src/browser'
const {NC_HOST:host,NC_TRIAL:trial}=process.env
assert(host==='vs'||host==='ag')
assert(trial && /^nc-writing-[a-f0-9]{32}$/.test(trial))
const base=path.join(os.tmpdir(),trial,host)
const shelf=path.join(base,'书柜')
assert(fs.readdirSync(shelf).length===0)
const profile=path.join(base,'profile','User','globalStorage','novelcraft.novelcraft','author-profile.json')
const defaults={...newAuthorDefaults('desk'),onboardingCompleted:true,showFirstChapterTips:false,
  silentChecks:['timeline','foreshadow'],silentTrigger:'save',notifyBadge:true}
const record={schema:1,revision:'c'.repeat(32),defaults,paths:{shelf:'',simulator:'',exchange:''}}
assert(isAuthorProfile(record))
fs.mkdirSync(path.dirname(profile),{recursive:true})
fs.writeFileSync(profile,JSON.stringify(record,null,2),{flag:'wx'})
const title=host==='vs'?'潮声 独白':'江行考 初编'
const book=path.join(shelf,title)
const folder=host==='vs'?'vol-01':'sec-01'
fs.mkdirSync(path.join(book,'chapters',folder),{recursive:true})
fs.mkdirSync(path.join(book,'.novel'))
fs.writeFileSync(path.join(book,'book.yaml'),'title: '+title+'\nkind: novel\n',{flag:'wx'})
const docs=[
  ['初冬','关雨昨天拆开了家信。','<!-- @note: 不出书稿的隐蔽备注 -->','易岚拆下风铃，关上玻璃窗。','闻雪走了，街灯还亮着。','树影晃了晃。屋里没有人。'],
  ['上灯','她在窗下剥完最后一颗花生。'],
  ['邻里','老姚在楼梯口亲口告诉关雨，备用钥匙在木马肚子里。'],
  ['归来','关雨进门，把背包放在椅背上。','她照家信里写的，从木马肚子里取出备用钥匙。'],
]
const chapters=docs.map(([title,...paragraphs],i)=>{
  const id='ch-00'+(i+1)
  const source='chapters/'+folder+'/'+id+'.md'
  const text='---\r\n# 留白\r\nid: '+id+'\r\ntitle: "'+title+'"   # 原题\r\norder: '+(i+1)+'\r\n---\r\n\r\n'+paragraphs.join('\r\n\r\n')+'\r\n'
  fs.writeFileSync(path.join(book,source),'\uFEFF'+text,{flag:'wx'})
  return chapterFromText(text.replace('关雨昨天拆开了家信。','关雨从没拆开那封家信。'),id,'\r\n',source)
})
const index=new EvidenceIndex({chapters,entries:[],branch:'main'})
const last=chapters[3]
const batch=planEvidenceAudit(index,{source:last.sourcePath!,mode:'before',line:1,start:0,end:last.paragraphs[1].length},4800).batches[0]
assert(!/隐蔽备注|@note/.test(batch.prompt))
fs.writeFileSync(path.join(base,'only-audit.sha256'),createHash('sha256').update(batch.prompt).digest('hex'),{flag:'wx'})
