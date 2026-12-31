import { afterEach, test, expect } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { bookDestination, createBookCard, importExperimentResult, prepareBookBrief } from '../src/bookStarter'
import { gitProcessEnv } from '../src/git'
import { initNovelProject } from '../src/project'
import { loadStyleGuide, loadWorkspaceEntries } from '../src/workspace'

const dirs: string[] = []
function temp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '墨枢 建书-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { force: true, recursive: true })
})

test('新书只纳入确认过的对应偏好，独立主线干净，示例维持原文', () => {
  const brief = { style: '短句为主', world: '湖中有城', study: '考校异文', role: '不知城中事' }
  for (const template of ['novel', 'academic', 'example'] as const) {
    const root = temp()
    const { history } = initNovelProject(root, '城录', { template, brief })
    expect(history).toBeTruthy()
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' })).toBe('')
    const entries = loadWorkspaceEntries(root)
    const style = loadStyleGuide(root) ?? ''
    const full = JSON.stringify({ entries, style })
    if (template !== 'example') expect(style).toContain(brief.style)
    if (template === 'novel') {
      expect(style).toContain(brief.role)
      expect(entries.find(e => e.name === '世界观')?.detail).toContain(brief.world)
      expect(full).not.toContain(brief.study)
    } else {
      expect(full).not.toContain(brief.world)
      expect(full).not.toContain(brief.role)
      if (template === 'academic') expect(entries.find(e => e.name === '研究问题')?.category).toBe('proposition')
      else expect(full).not.toContain(brief.style)
    }
    for (const part of prepareBookBrief(template, brief)) expect(fs.readFileSync(path.join(root, part.file), 'utf8')).toContain(part.body)
  }
})

test('书柜内按标题建子目录，不挤占空书柜、不覆盖已有书或往书中嵌套', () => {
  const dir = temp()
  expect(bookDestination(dir, '山海', true)).toBe(path.join(fs.realpathSync(dir), '山海'))
  expect(bookDestination(dir, '山海', false)).toBe(fs.realpathSync(dir))
  for (const title of ['x.', 'nul', 'a/b', '..', 'x\\z', 'D:私有', 'x\n']) {
    expect(() => bookDestination(dir, title, true)).toThrow()
  }
  fs.mkdirSync(path.join(dir, '山海'))
  expect(() => bookDestination(dir, '山海', true)).toThrow()
  fs.writeFileSync(path.join(dir, 'book.yaml'), '')
  expect(() => bookDestination(path.join(dir, '山海'), '山海', true)).toThrow()
})

test('新卡片可检索，卡名不能越界或覆盖，链接目录不可借写', () => {
  const dir = temp()
  fs.writeFileSync(path.join(dir, 'book.yaml'), '')
  const card = createBookCard(dir, 'character', '苏 晴', 'ch-002')
  const before = fs.readFileSync(card, 'utf8')
  expect(loadWorkspaceEntries(dir)[0]?.name).toBe('苏 晴')
  expect(before).toContain('ch-002')
  for (const title of ['苏 晴', '../旧稿', 'con', 'x\u0000']) expect(() => createBookCard(dir, 'character', title)).toThrow()
  expect(fs.readFileSync(card, 'utf8')).toBe(before)
  const outside = temp()
  fs.symlinkSync(outside, path.join(dir, 'sources'), 'junction')
  expect(() => createBookCard(dir, 'source', '越界')).toThrow()
  expect(fs.readdirSync(outside)).toEqual([])
})

test('实验结果原样导入，三种格式都能在现有数据层回读，重名和畸形指标表被拒绝', () => {
  const root = temp()
  const dir = temp()
  fs.writeFileSync(path.join(root, 'book.yaml'), '')
  for (const [name, data] of [['气温.json', '\uFEFF{"delta":23}'], ['水位.yaml', 'delta: 23\n'], ['传感器.csv', 'metric,value\r\ndelta,23\r\n']]) {
    const src = path.join(dir, name)
    fs.writeFileSync(src, data)
    const output = importExperimentResult(root, src)
    expect(fs.readFileSync(output, 'utf8')).toBe(data)
    expect(loadWorkspaceEntries(root).find(e => e.sourcePath === 'results/' + name)?.dataBindings?.[0]?.liveValue).toBe(23)
    expect(() => importExperimentResult(root, src)).toThrow()
  }
  for (const [name, data] of [['x.json', '{}'], ['x.md', 'k: 2'], ['x.csv', 'metric,value\na,1\nA,2'], ['x.yml', 'a: 2\n[:\n'], ['x.json', ' '.repeat(1048577)]]) {
    const src = path.join(dir, name)
    fs.writeFileSync(src, data)
    expect(() => importExperimentResult(root, src)).toThrow()
  }
  expect(fs.readdirSync(path.join(root, 'results'))).toHaveLength(3)
})

test('只导入能逐项核对的指标，不写入重复键、凭据或未展示的附带结构', () => {
  const root = temp(), dir = temp()
  fs.writeFileSync(path.join(root, 'book.yaml'), '')
  for (const [ext, data] of [
    ['json', '{"water":2,"water":3}'], ['json', '{"w":1,"\\u0077":2}'], ['json', '{"v":1,"V":2}'],
    ['json', '{"data":1,"extra":{"unrelated":true}}'], ['yaml', 't: 1\nr: [1, 2]\n'],
    ['json', '{"n":1,"a":null}'], ['json', '{"p":1,"\\u0061piKey":"test"}'],
    ['yaml', 'n: 1\n# password: synthetic-only\n'], ['csv', 'metric,value\naccess_token,example\n'],
    ['json', JSON.stringify({name:'sk-' + 'x'.repeat(20)})],
  ]) {
    const file = path.join(dir, '样本.' + ext)
    fs.writeFileSync(file, data)
    expect(() => importExperimentResult(root, file)).toThrow()
    expect(fs.readFileSync(file, 'utf8')).toBe(data)
  }
  expect(fs.existsSync(path.join(root,'results'))).toBe(false)
  const good = path.join(dir,'样本.json')
  fs.writeFileSync(good, '{"温差":-1.75,"河段":"上游","q":1.5e-3}')
  expect(fs.readFileSync(importExperimentResult(root,good),'utf8')).toBe(fs.readFileSync(good,'utf8'))
})

test('桌面宿主丢失空配置项时仅还原同名 Git 助手前的重置项，父进程保持原样', () => {
  const env = {
    ...process.env,
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'credential.https://example.invalid.helper',
    GIT_CONFIG_KEY_1: 'credential.https://example.invalid.helper',
    GIT_CONFIG_VALUE_0: undefined,
    GIT_CONFIG_VALUE_1: 'example',
  }
  const fixed = gitProcessEnv(env)
  expect(fixed.GIT_CONFIG_VALUE_0).toBe('')
  expect(fixed.GIT_CONFIG_VALUE_1).toBe('example')
  expect(env.GIT_CONFIG_VALUE_0).toBeUndefined()
  for (const changed of [
    { GIT_CONFIG_KEY_0: 'credential.helper' },
    { GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_KEY_1: 'user.name' },
    { GIT_CONFIG_VALUE_0: 'original' },
    { GIT_CONFIG_VALUE_1: undefined },
  ]) {
    const other = { ...env, ...changed }
    expect(gitProcessEnv(other)).toBe(other)
  }
  const cwd = temp()
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd, env: fixed })
  expect(fs.existsSync(path.join(cwd, '.git'))).toBe(true)
})
