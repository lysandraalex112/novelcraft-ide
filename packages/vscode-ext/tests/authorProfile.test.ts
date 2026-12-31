import { afterEach, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isAuthorProfile, isSetupRequest, chapterDefaults, newAuthorDefaults } from '../../shared/authorProfile'
import { initialProfile, readAuthorProfile, saveAuthorProfile } from '../src/authorStorage'

const dirs: string[] = []
function temp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '墨枢 首装-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { force: true, recursive: true })
})

test('引导消息只接受白名单，网页不能替宿主指定路径、夹带密钥或越权开通接口', () => {
  const defaults = newAuthorDefaults('research')
  const profile = initialProfile()
  const save = { type: 'setupSave', defaults, revision: 'initial', bookshelf: true }
  expect(isSetupRequest(save)).toBe(true)
  expect(isSetupRequest({ ...save, paths: profile.paths })).toBe(false)
  expect(isSetupRequest({ ...save, defaults: { ...defaults, paper: { ...defaults.paper, size: 99 } } })).toBe(false)
  expect(isSetupRequest({ ...save, defaults: { ...defaults, brief: { ...defaults.brief, world: 'sk-' + 'a'.repeat(27) } } })).toBe(false)
  expect(isSetupRequest({ type: 'setupAction', action: 'run' })).toBe(false)
  expect(isSetupRequest({ type: 'setupLocation', key: 'shelf', clear: false, path: 'x' })).toBe(false)
  expect(isAuthorProfile({ ...profile, schema: 2 })).toBe(false)
  expect(isAuthorProfile({ ...profile, defaults: { ...defaults, apiKey: '123' } })).toBe(false)
  expect(isAuthorProfile({ ...profile, defaults: { ...defaults, paper: { ...defaults.paper, theme: '__proto__' } } })).toBe(false)
})

test('本机档案原子保存、重读与过期保护，章节仅取得纸面和通道选择', () => {
  const dir = temp()
  const d = newAuthorDefaults('focus')
  d.brief.world = '不送给正文'
  const { profile: initial } = readAuthorProfile(dir, dir)
  const saved = saveAuthorProfile(dir, initial.revision, d, initial.paths)
  if (!saved.ok) throw new Error(saved.message)
  expect(readAuthorProfile(dir).profile).toEqual(saved.profile)
  expect(chapterDefaults(saved.profile)).toEqual({ layout: 'focus', revision: saved.profile.revision, paper: d.paper, channel: 'subscription', ticketPolicy: 'askEveryTime', tokenBudget: 4800 })
  expect(saveAuthorProfile(dir, initial.revision, newAuthorDefaults(), initial.paths).ok).toBe(false)
  expect(readAuthorProfile(dir).profile.defaults.brief.world).toBe('不送给正文')
  const lock = path.join(dir, 'author-profile.json.lock')
  fs.writeFileSync(lock, 'busy')
  expect(saveAuthorProfile(dir, saved.profile.revision, d, initial.paths).ok).toBe(false)
  expect(fs.readFileSync(lock, 'utf8')).toBe('busy')
  fs.unlinkSync(lock)
  expect(saveAuthorProfile(dir, saved.profile.revision, newAuthorDefaults(), initial.paths).ok).toBe(true)
  expect(fs.readdirSync(dir)).toEqual(['author-profile.json'])
})

test('损坏或未来版本的作者档案不被空白设置覆盖', () => {
  const dir = temp()
  const file = path.join(dir, 'author-profile.json')
  for (const data of ['{', '{"schema":2}', 'a'.repeat(65537)]) {
    fs.writeFileSync(file, data)
    const { readOnly, profile } = readAuthorProfile(dir)
    expect(readOnly).toBeTruthy()
    expect(saveAuthorProfile(dir, profile.revision, profile.defaults, profile.paths).ok).toBe(false)
    expect(fs.readFileSync(file, 'utf8')).toBe(data)
  }
  expect(readAuthorProfile(undefined).readOnly).toBeTruthy()
})
