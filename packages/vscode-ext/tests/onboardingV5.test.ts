import { expect, test } from 'bun:test'
import { storagePresets } from '../src/authorStorage'
import { chapterDefaults, hydrateLegacyAuthorProfile, isSetupRequest, newAuthorDefaults, personaDefaults } from '../../shared/authorProfile'
import { isViewEvent } from '../../shared/protocol'
import { browseTargets } from '../../shared/importProtocol'
import { installSharedVscodeMock } from './vscodeMock'

test('推荐位置只给本机可用磁盘，跳过系统盘、只读与空间不足，兼容 Mac 和 Linux', () => {
  const pc = { platform: 'win32' as const, home: 'C:\\Users\\林 渡', systemDrive: 'C:' }
  const all = storagePresets({ ...pc, available: () => true })
  expect(all.map(o => o.path)).toEqual(['D:\\墨枢书柜', 'C:\\Users\\林 渡\\Documents\\墨枢书柜'])
  expect(storagePresets({ ...pc, available: p => p.startsWith('C:') })).toEqual([all[1]])
  expect(storagePresets({ ...pc, systemDrive: 'D:', available: p => !p.startsWith('E:') })[0].path).toBe('F:\\墨枢书柜')
  expect(storagePresets({ ...pc, available: () => false })).toEqual([])
  const mac = { platform: 'darwin' as const, home: '/Users/林渡', volumes: ['外置 书', '只读', '.hidden', '../xx'] }
  expect(storagePresets({ ...mac, available: p => !p.includes('只读') }).map(o => o.path))
    .toEqual(['/Users/林渡/Documents/墨枢书柜', '/Volumes/外置 书/墨枢书柜'])
  expect(storagePresets({ platform: 'linux', home: '/home/作者', available: () => true })[0].path)
    .toBe('/home/作者/Documents/墨枢书柜')
})

test('七处原生浏览只接收字段枚举，文稿可多选，拒绝网页路径、伪造选项与冲突授权', async () => {
  installSharedVscodeMock()
  const { browseOptions } = await import('../src/setupImport')
  for (const target of browseTargets) {
    expect(isViewEvent({ type: 'browsePath', target })).toBe(true)
    expect(isViewEvent({ type: 'browsePath', target, path: 'D:\\文库' })).toBe(false)
    const file = ['importFiles', 'tavern', 'simulator'].includes(target)
    expect(browseOptions(target)).toMatchObject({ canSelectFiles: file, canSelectFolders: !file })
  }
  expect(browseOptions('importFiles')).toMatchObject({ canSelectMany: true, filters: { 文稿: ['txt', 'md', 'markdown'] } })
  expect(browseOptions('tavern').filters).toEqual({ 酒馆角色卡: ['png', 'json'] })
  expect(isSetupRequest({ type: 'chooseStorage', id: 'D:\\外部' })).toBe(false)
  expect(isSetupRequest({ type: 'browsePath', target: '__proto__' })).toBe(false)
  const defaults = personaDefaults('light')
  const choices = { onlyProse: false, bgExtractWorld: true, bgAuditLoreDrift: false, skeleton: true, followHabits: true, overrides: [] }
  const req = { type: 'importConfirm', choices, previewId: 'a'.repeat(64), title: '青山', defaults, revision: 'initial' }
  expect(isViewEvent(req)).toBe(true)
  for (const bad of [{ onlyProse: true }, { bgAuditLoreDrift: true }, { path: 'file' },
    { overrides: [{ id: 'a'.repeat(64), kind: 'rawFile' }] }]) {
    expect(isViewEvent({ ...req, choices: { ...choices, ...bad } })).toBe(false)
  }
  expect(isViewEvent({ ...req, sourcePath: '/tmp/input' })).toBe(false)
  expect(isViewEvent({ ...req, title: '..\\a' })).toBe(false)
})

test('三种作者分流默认值、预览 26 无损读取与章节偏好隔离', () => {
  expect(personaDefaults('light')).toMatchObject({
    layout: 'focus', palette: 'antigravity', syncPaperWithIde: false,
    paper: { theme: 'antigravity', quoteStyle: 'corner' }, silentTrigger: 'manual',
  })
  expect(personaDefaults('webnovel')).toMatchObject({ layout: 'desk', paper: { quoteStyle: 'curly' }, genres: ['xianxia'] })
  expect(personaDefaults('scholar')).toMatchObject({ layout: 'research', template: 'academic' })
  const original = newAuthorDefaults('desk')
  original.paper.theme = 'xuan'
  const { persona, onboardingCompleted, showFirstChapterTips, lightCardMode, citationMode, palette, enableBookChecks, ...defaults } = original
  const old = { defaults, revision: 'f'.repeat(32), schema: 1, paths: { shelf: '', simulator: '', exchange: '' } }
  const next = hydrateLegacyAuthorProfile(old)!
  expect(next.defaults).toMatchObject({ ...defaults, palette: 'xuan', onboardingCompleted: true })
  expect(Object.keys(chapterDefaults(next)).sort()).toEqual(['channel', 'layout', 'paper', 'revision', 'ticketPolicy', 'tokenBudget'])
  expect(hydrateLegacyAuthorProfile({ ...old, defaults: { ...defaults, apiKey: 'x' } })).toBeUndefined()
  expect(hydrateLegacyAuthorProfile({ ...old, defaults: { ...defaults, persona: 'light' } })).toBeUndefined()
})
