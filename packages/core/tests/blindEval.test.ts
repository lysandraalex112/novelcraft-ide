import { expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const SCRIPT = path.resolve(import.meta.dir, '../../../scripts/t2/blind.mts')

test('M4 盲评 prepare -> score 全链路与非法输入拦截', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-blind-'))
  try {
    const input = path.join(dir, 'candidates.json')
    const out = path.join(dir, 'round1')
    fs.writeFileSync(
      input,
      JSON.stringify([
        {
          id: 'Q1',
          正文: '仅正文版',
          定稿范例: '范例版',
          本人改稿对: '改稿对版',
          明确条件: '条件版',
          打乱配对: '打乱版',
        },
        {
          id: 'Q2',
          正文: '仅正文2',
          定稿范例: '范例2',
          本人改稿对: '改稿对2',
          明确条件: '条件2',
          打乱配对: '打乱2',
        },
      ]),
      'utf8',
    )

    execFileSync(process.execPath, [SCRIPT, 'prepare', input, out], { encoding: 'utf8' })
    const review = JSON.parse(fs.readFileSync(path.join(out, '审读.json'), 'utf8')) as Array<{ id: string; 候选: string[] }>
    const key = JSON.parse(fs.readFileSync(path.join(out, '分组保密.json'), 'utf8')) as Array<{ id: string; order: string[] }>
    expect(review).toHaveLength(2)
    expect(JSON.stringify(review)).not.toContain('本人改稿对')

    // 重名输出目录必须拒绝
    expect(() => execFileSync(process.execPath, [SCRIPT, 'prepare', input, out], { stdio: 'pipe' })).toThrow()

    // 填写合成登记（全部选第 1 项并标记无严重错误）
    const sheetPath = path.join(out, '登记.json')
    fs.writeFileSync(
      sheetPath,
      JSON.stringify([
        { id: 'Q1', 首选: 1, 留稿: 1, 返修秒: 12, 严重事实错误: [] },
        { id: 'Q2', 首选: 0, 留稿: 0, 返修秒: null, 严重事实错误: [2] },
      ]),
      'utf8',
    )

    const raw = execFileSync(process.execPath, [SCRIPT, 'score', sheetPath, out], { encoding: 'utf8' })
    const summary = JSON.parse(raw) as {
      样本: number
      分组: Array<{ 组别: string; 首选: number; 留稿: number; 返修秒: number[]; 严重事实错误: number }>
    }
    expect(summary.样本).toBe(2)
    const q1FirstArm = key.find((k) => k.id === 'Q1')!.order[0]
    const q2ErrArm = key.find((k) => k.id === 'Q2')!.order[1]
    expect(summary.分组.find((g) => g.组别 === q1FirstArm)?.首选).toBe(1)
    expect(summary.分组.find((g) => g.组别 === q1FirstArm)?.留稿).toBe(1)
    expect(summary.分组.find((g) => g.组别 === q2ErrArm)?.严重事实错误).toBe(1)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
