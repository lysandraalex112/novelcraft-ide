import fs from 'node:fs'
import path from 'node:path'
import { randomInt } from 'node:crypto'

const arms = ['正文', '定稿范例', '本人改稿对', '明确条件', '打乱配对'] as const
type Arm = (typeof arms)[number]
type Key = { id: string; order: Arm[] }
function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
function validate(rows: unknown): Record<string, unknown>[] {
  if (!Array.isArray(rows) || !rows.length) throw Error()
  const seen = new Set<string>()
  return rows.map((r: unknown) => {
    if (!object(r) || typeof r.id !== 'string' || !/^Q\d+$/.test(r.id) || seen.has(r.id)) throw Error()
    seen.add(r.id)
    return r
  })
}
const [mode, input, output] = process.argv.slice(2)
function write(name: string, data: unknown) {
  fs.writeFileSync(path.join(output, name + '.json'), JSON.stringify(data, null, 2), {
    flag: 'wx',
    mode: 0o600,
  })
}
try {
  const rows = validate(JSON.parse(fs.readFileSync(input, 'utf8')))
  if (mode === 'prepare') {
    const key: Key[] = []
    const review = rows.map((r) => {
      const order = [...arms]
      for (let i = order.length - 1; i > 0; i--) {
        const j = randomInt(i + 1)
        ;[order[i], order[j]] = [order[j], order[i]]
      }
      key.push({ id: String(r.id), order })
      return {
        id: r.id,
        候选: order.map((a) => {
          const value = r[a]
          if (typeof value !== 'string' || !value.trim()) throw Error()
          return value
        }),
      }
    })
    fs.mkdirSync(output)
    write('审读', review)
    write('分组保密', key)
    write(
      '登记',
      review.map(({ id }) => ({ id, 首选: null, 留稿: null, 返修秒: null, 严重事实错误: [] })),
    )
  } else if (mode === 'score') {
    const key = validate(JSON.parse(fs.readFileSync(path.join(output, '分组保密.json'), 'utf8')))
    if (rows.length !== key.length) throw Error()
    const stats = arms.map((组别) => ({ 组别, 首选: 0, 留稿: 0, 返修秒: [] as number[], 严重事实错误: 0 }))
    for (const row of rows) {
      const order: unknown = key.find((k) => k.id === row.id)?.order
      if (!Array.isArray(order) || order.length !== 5 || !arms.every((a) => order.includes(a))) throw Error()
      function index(value: unknown) {
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 5) throw Error()
        return value
      }
      const first = index(row.首选),
        kept = index(row.留稿)
      if (!Array.isArray(row.严重事实错误)) throw Error()
      for (const n of new Set(row.严重事实错误)) {
        if (!index(n)) throw Error()
        stats[arms.indexOf(order[n - 1])].严重事实错误++
      }
      if (first) stats[arms.indexOf(order[first - 1])].首选++
      if (kept) {
        const s = stats[arms.indexOf(order[kept - 1])]
        s.留稿++
        if (typeof row.返修秒 !== 'number' || !Number.isFinite(row.返修秒) || row.返修秒 < 0) throw Error()
        s.返修秒.push(row.返修秒)
      }
    }
    console.log(JSON.stringify({ 样本: rows.length, 分组: stats }, null, 2))
  } else throw Error()
} catch {
  console.error('请检查匿名编号、五组候选、评分与目录。准备时指定不存在的新目录，评分时指定已有分组目录。')
  process.exitCode = 1
}
