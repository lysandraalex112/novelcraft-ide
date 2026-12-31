import { expect, test } from 'bun:test'
import { TicketConsent } from '../src/ticketConsent'
import { initialProfile } from '../src/authorStorage'
import { hydrateLegacyAuthorProfile } from '../../shared/authorProfile'
import { installSharedVscodeMock } from './vscodeMock'

test('会话授权不写入档案，不跨书、线、通道、地址、模型或窗口', () => {
  const profile = initialProfile()
  profile.defaults.ticketPolicy = 'sessionQuiet'
  expect(hydrateLegacyAuthorProfile(profile)).toEqual(profile)
  const request = { book:'甲', branch:'main', route:'custom' as const, url:'https://example.test/a', model:'model' }
  for (const change of [{ book:'乙' },{ branch:'draft' }, { url:'https://example.test/b' },{ model:'changed' }]) {
    const c = new TicketConsent()
    const first = c.request(request, 'sessionQuiet')
    expect(first.approved).toBe(false)
    expect(c.active).toBe(false)
    first.remember()
    expect(c.request(request, 'sessionQuiet').approved).toBe(true)
    expect(new TicketConsent().request(request, 'sessionQuiet').approved).toBe(false)
    expect(c.request({ ...request, route:'subscription' }, 'sessionQuiet').approved).toBe(false)
    expect(c.request(request, 'askEveryTime').approved).toBe(false)
    expect(c.request(request, 'localOnly').valid()).toBe(false)
    expect(c.request({ ...request, ...change }, 'sessionQuiet').approved).toBe(false)
    expect(first.valid()).toBe(false)
    first.remember()
    expect(c.active).toBe(false)
  }
})

test('确认框仍在等待时撤销，迟到的结果不得重新授权', () => {
  const c = new TicketConsent()
  const target = { book:'甲', branch:'main', route:'subscription' as const }
  const pending = c.request(target, 'sessionQuiet')
  c.invalidate()
  pending.remember()
  expect(pending.valid()).toBe(false)
  expect(c.request(target, 'sessionQuiet').approved).toBe(false)
})

test('宿主设置回读逐项校验，不影响未修改的偏好与原始档案', async () => {
  installSharedVscodeMock()
  const {profileFromSettings} = await import('../src/configSync')
  const src = initialProfile()
  const first = profileFromSettings(src, key => new Map<string, unknown>([
    ['layout','research'],['fontSize',23],['chapterTokenBudget',8000],['font','invalid'],
    ['silentCheckTrigger','manual'],['silentChecks',['timeline','dataDrift']],
    ['backgroundTicketPolicy','sessionQuiet'],['defaultBookshelfPath','../相对位置'],
  ]).get(key))
  expect(first.defaults.paper.size).toBe(23)
  expect(first.defaults.paper.font).toBe('song')
  expect(first.defaults.paper.markMode).toBe('research')
  expect(first.defaults.tokenBudget).toBe(8000)
  expect(first.defaults.ticketPolicy).toBe('sessionQuiet')
  expect(first.defaults.silentTrigger).toBe('manual')
  expect(first.defaults.silentChecks).toEqual(['timeline','dataDrift'])
  expect(first.paths.shelf).toBe('')
  expect(src).toEqual(initialProfile())
})
