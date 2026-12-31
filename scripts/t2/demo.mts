// 仅用于第 31 号方案的浏览器演练。无宿主、无存储、无模型。
import { MemoryReview, confirm as approve } from './review.mts'
import type { Evidence, Target } from './review.mts'

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id)
  if (!element) throw new Error('试读页缺少控件')
  return element as T
}
const chapter = el('chapter')
const panel = el('review')
const focus = el('start')
const candidates = el('candidates')
const notice = el('notice')
const initial = [
  '苏晴一眼就认出，那是掌门的私印。',
  '她举起灯，心道，果然是掌门的印。',
  '直到这时，苏晴才知道，玉简上盖的是掌门的私印。',
]
const suggested = ['苏晴一眼就瞧见，玉简背面有道朱红的印痕。','她举起灯，只看清了半个篆字。','直到这时，苏晴才敢确定，玉简上盖的是掌门的私印。']
const names = ['第 3 章 · 雪渡', '第 7 章 · 夜读', '第 12 章 · 印谱']
const ids = [3, 7, 12]
let docs: Target[] = []
let drafts: string[] = []
let sessions: MemoryReview[] = []
let later = false, completed = false
let stamp: number[] = []
let confirmIndex = -1
const op = (i: number) => 'review-' + i
const button = (title: string, fn: () => void, primary = false) => {
  const b = document.createElement('button')
  b.textContent = title
  b.onclick = fn
  if (primary) b.className = 'primary'
  return b
}
function note(status: string) { notice.textContent = status }
function refs(i: number): Evidence[] {
  const required = i === 2 ? [0, 1] : [2]
  return required.map(idx => ({ field: names[idx], version: docs[idx].revision, quote: docs[idx].text }))
}
function render() {
  const anyApplied = sessions.some(s => s.results.size > 0)
  el<HTMLButtonElement>('early').disabled = anyApplied || completed
  el<HTMLButtonElement>('late').disabled = anyApplied || completed
  el<HTMLButtonElement>('keep').disabled = anyApplied || completed
  el<HTMLButtonElement>('drift').disabled = completed || !!sessions[2].results.size
  el('early').setAttribute('aria-pressed', String(!later && !completed))
  el('late').setAttribute('aria-pressed', String(later && !completed))
  const targets = completed ? [] : later ? [2] : [0, 1]
  const readonly = [0, 1, 2].filter(i => !targets.includes(i))
  const sources = el('evidence')
  sources.replaceChildren()
  for (const i of readonly) {
    const line = document.createElement('p')
    line.textContent = names[i] + '　' + docs[i].text
    sources.appendChild(line)
  }
  candidates.replaceChildren()
  for (const i of targets) {
    const d = docs[i], s = sessions[i], id = op(i)
    const kept = s.choices.get(id) === '保留原稿'
    const changed = stamp[i] !== docs[2].revision
    const row = document.createElement('section')
    const h = document.createElement('h4')
    h.textContent = names[i] + (s.results.size ? '　已应用到示例' : kept ? '　保留原句' : changed ? '　请重新核对' : '')
    const p = document.createElement('p')
    p.textContent = d.text
    p.className = 'quote'
    row.append(h,p)
    candidates.append(row)
    if (s.results.size) continue
    if (kept) {
      row.append(button('重新考虑第 ' + ids[i] + ' 章', () => {
        s.choices.delete(id)
        confirmIndex = -1
        render()
        note(changed ? '现稿或依据变了，请先重新核对。' : '已恢复候选，尚未应用。')
      }))
      continue
    }
    const field = document.createElement('textarea')
    field.rows = 2
    field.setAttribute('aria-label','第 ' + ids[i] + ' 章候选句')
    field.value = drafts[i]
    const acceptedVersion = { version: 1, id, replacement: field.value }
    const actions = document.createElement('div')
    actions.className = 'actions'
    const range = { start: 0, end: d.text.length, quote: d.text }
    const confirmTitle = '核对第 ' + ids[i] + ' 章'
    const show = () => {
      actions.replaceChildren()
      actions.classList.toggle('confirming', confirmIndex === i && !changed)
      if (changed) {
        actions.append(button('已重读新' + (i === 2 ? '原句' : '依据') + '，重新核对', () => {
          stamp[i] = docs[2].revision
          confirmIndex = -1
          render()
          note(i === 2 ? '原句已更新，旧候选仍保留。请按新稿重新核对。' : '新依据已确认。请核对候选句，尚未写入。')
        }))
      } else if (confirmIndex === i) {
        const snapshot = approve(id,d,range,acceptedVersion,refs(i))
        actions.append(button('先不应用',()=>{confirmIndex=-1;render();note('尚未应用本句。')}))
        const apply = button('确认应用第 ' + ids[i] + ' 章这一句', () => {
          if (confirmIndex !== i || drafts[i] !== acceptedVersion.replacement) return
          const result = s.apply(snapshot, docs[i], range, acceptedVersion, refs(i))
          confirmIndex = -1
          if (result.status === '已应用') {
            docs[i] = result.doc
            note('第 ' + ids[i] + ' 章已更新。只改变本页示例，不写任何文件。')
          } else note('原句或依据已变，请重新核对。')
          render()
        },true)
        apply.onkeydown = e => { if (e.repeat) e.preventDefault() }
        actions.append(apply)
      } else {
        const accept = button(confirmTitle, () => {
          confirmIndex = i
          render()
          note('准备应用第 ' + ids[i] + ' 章这一句。请对照现稿与候选，再明确确认。')
          const heading = candidates.querySelectorAll('h4')[targets.indexOf(i)]
          if (heading) { heading.tabIndex = -1; heading.focus({preventScroll:true}) }
        }, true)
        accept.disabled = field.value.trim() === '' || field.value === d.text || /[\r\n]/u.test(field.value)
        actions.append(button('保留原句', () => {
          s.choices.set(id, '保留原稿')
          confirmIndex = -1
          render()
          note('第 ' + ids[i] + ' 章保留原句。可以重新考虑，候选未丢弃。')
        }), accept)
      }
    }
    field.oninput = () => {
      drafts[i] = field.value
      acceptedVersion.replacement = field.value
      if (confirmIndex !== -1 && confirmIndex !== i) {
        const cursor = field.selectionStart
        confirmIndex = -1
        render()
        const active = candidates.querySelector<HTMLTextAreaElement>('[aria-label="第 ' + ids[i] + ' 章候选句"]')
        active?.focus()
        if (cursor !== null) active?.setSelectionRange(cursor,cursor)
      } else { confirmIndex = -1; show() }
      note(/[\r\n]/u.test(field.value) ? '这次只替换一句，请去掉换行。' : '仅编辑候选。尚未应用。')
    }
    field.disabled = changed
    row.append(field,actions)
    show()
  }
}
function reset() {
  docs = initial.map((text,i) => ({ book: '雪夜回声', branch: '主线', document: names[i], revision: 1, text }))
  sessions = initial.map((_,i) => {
    const session = new MemoryReview()
    session.receive(op(i))
    session.view(op(i))
    return session
  })
  drafts = [...suggested]
  stamp = [1,1,1]
  later = completed = false
  confirmIndex = -1
  note('还没有改变示例。下方候选可手改，按章分别确认。')
  render()
}
function leave() {
  if (confirmIndex >= 0) {
    confirmIndex = -1
    render()
    note('已收起确认，候选保留。再次按 Esc 可返回原句。')
    el('back').focus()
    return
  }
  panel.hidden = true
  chapter.hidden = false
  const kept = ids.filter((_,i) => (later ? i === 2 : i !== 2) && sessions[i].choices.get(op(i)) === '保留原稿')
  const applied = ids.filter((_,i)=>sessions[i].results.size)
  el('history').textContent = completed ? '本轮保留悬念。正文与台账未变。' :
    (kept.length ? '第 ' + kept.join('、') + ' 章保留原句。' : '') +
    (applied.length ? '示例已应用到第 ' + applied.join('、') + ' 章。' : '没有应用候选。此次选择仍保留在页面内。')
  focus.focus({preventScroll:true})
  chapter.scrollIntoView({block:'center'})
}
focus.onclick = () => {
  chapter.hidden = true
  panel.hidden = false
  el('back').focus({preventScroll:true})
  panel.scrollIntoView({block:'start'})
}
el('back').onclick = () => {
  if (confirmIndex !== -1) {
    confirmIndex = -1
    render()
    note('上次确认已收起，请重新核对。')
  }
  leave()
}
el('reset').onclick = reset
for (const k of ['early','late']) {
  el(k).onclick = () => {
    later = k === 'late'
    confirmIndex = -1
    render()
    note(later ? '只核对第 12 章。第 3、7 章转为只读依据。' : '逐章确认第 3、7 章。第 12 章只读。')
  }
}
el('keep').onclick = () => {
  completed = true
  confirmIndex = -1
  render()
  note('只收起本轮问题。没有写入设定或台账。')
}
el('drift').onclick = () => {
  const old = docs[2]
  docs[2] = { ...old, revision: old.revision+1, text: old.revision % 2 === 1 ? '这一次，苏晴终于敢把印主的名字说出来。' : initial[2] }
  confirmIndex = -1
  render()
  note('模拟外部改动。旧确认失效，已经应用的句子不回滚。')
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !e.repeat && !e.isComposing && !panel.hidden
    && (panel.contains(document.activeElement) || document.activeElement === document.body)) {
    e.preventDefault()
    leave()
  }
})
reset()

for (const table of document.querySelectorAll<HTMLTableElement>('.md table')) {
  const cols = [...table.querySelectorAll('th')].map(th => th.textContent)
  for (const row of table.querySelectorAll('tbody tr')) {
    row.querySelectorAll('td').forEach((td,i) => { td.dataset.role = cols[i] ?? '' })
  }
}
function openBasis() {
  if (location.hash.startsWith('#basis')) el<HTMLDetailsElement>('basis').open = true
}
window.addEventListener('hashchange',openBasis)
openBasis()
