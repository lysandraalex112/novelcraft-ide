import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const source = 'docs/31-executable-master-plan.md'
const file = fileURLToPath(import.meta.url)
const root = path.resolve(path.dirname(file), '../..')

/** 从主稿投影施工内容和最近一轮验证摘要，不读取作品。 */
export function readPlan() {
  const lines = readFileSync(path.join(root, source), 'utf8').split(/\r?\n/)
  const section = (id: string) => {
    const start = lines.findIndex(line => line.startsWith('## ' + id + '　'))
    const end = lines.findIndex((line, i) => i > start && line.startsWith('## '))
    if (start < 0 || end < 0) throw Error('无法识别第 ' + id + ' 节')
    return lines.slice(start + 1, end)
  }
  const table = (id: string, width: number) => {
    const rows = section(id).filter(s => s.startsWith('|')).slice(2)
      .map(line => line.split('|').slice(1,-1).map(cell => cell.trim()))
    if (!rows.length || rows.some(row => row.length !== width || row.some(c => !c))) {
      throw Error('请检查第 ' + id + ' 节表格')
    }
    return rows
  }
  const seen = new Set<string>()
  const batches = table('06',5).map(([label, dep, scope, accept, fallback]) => {
    const [id, estimate] = label.split(' · ')
    const requires = dep === '无' ? [] : dep.split('、')
    if (!/^M\d+[a-z]?$/u.test(id) || seen.has(id) || !estimate || requires.some(d => !seen.has(d))) {
      throw Error('批次、估时或前置顺序无效')
    }
    seen.add(id)
    return { id, estimate, requires, scope, accept, fallback }
  })
  const steps = section('07').filter(line => /^\d+\. /u.test(line))
  const progress = new Map<string,string>()
  for (const line of lines) {
    const match = line.match(/^\| (T2|M\d+[ab]?|A\d+) \| ([^|]+) \|$/)
    if (match) progress.set(match[1],match[2])
  }
  const firstCases = table('07',3).map(([label, input, expected]) => {
    const [id, test] = label.replaceAll('`','').split(' · ')
    if (!/^A\d+$/u.test(id) || !test?.endsWith('.test.ts')) throw Error('首批测试入口不明确')
    return {id, testFile:'packages/core/tests/'+test, input, expected, status:progress.get(id) ?? '待验收'}
  })
  const gates = table('08',3).map(([name, test, fallback]) => ({name,test,fallback}))
  if (batches[0].id !== 'M1a' || batches.length !== 7 || firstCases.length !== 5 || steps.length !== 6 || gates.length !== 6) {
    throw Error('T2 的施工范围已变化，请核对交接清单')
  }
  return { version:'T2', source, status:progress.get('T2') ?? '待验收', firstBatch:batches[0].id,
    batches:batches.map(b => ({...b,status:progress.get(b.id) ?? '待验收'})), firstCases, steps, gates }
}

if (process.argv[1] && path.resolve(process.argv[1]) === file) {
  console.log(JSON.stringify(readPlan(), null, 2))
}
