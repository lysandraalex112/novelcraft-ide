import { expect, test } from 'bun:test'
import { modelConnection } from '../src/modelConnection'

const route = 'novelcraft.manualModel.source.v1'
const legacy = 'novelcraft.manualModel.config.v1'
const password = 'novelcraft.manualModel.apiKey.v1'
const packet = 'novelcraft.manualModel.connection.v2'
const endpoint = { url: 'https://test.invalid/v1/chat/completions', model: 'local-fixture' }
const config = { ...endpoint, key: 'synthetic-password-only' }

function vault() {
  const data = new Map<string, unknown>()
  const privateData = new Map<string, string>()
  const status: boolean[] = []
  let revocations = 0
  const host = {
    globalState: {
      get: (k: string) => data.get(k),
      update: async (k: string, v: unknown) => { if (v === undefined) data.delete(k); else data.set(k, v) },
    },
    secrets: {
      get: async (k: string) => privateData.get(k),
      store: async (k: string, v: string) => { privateData.set(k, v) },
      delete: async (k: string) => { privateData.delete(k) },
    },
  }
  const start = () => modelConnection(host as unknown as Parameters<typeof modelConnection>[0],
    () => { revocations++ }, flag => status.push(flag))
  return { host, data, privateData, start, status, revocations: () => revocations }
}

test('旧版地址和密码按原配对只读使用，主动改配才迁移，可在全新实例恢复', async () => {
  const { start, data, privateData } = vault()
  data.set(legacy, endpoint)
  privateData.set(password, config.key)
  expect(await start().resolve()).toEqual(config)
  data.set(route, 'saved')
  const session = start()
  expect(await session.resolve()).toEqual(config)
  expect(await session.address()).toEqual(endpoint)
  expect(privateData.has(packet)).toBe(false)
  const changed = { ...config, url: 'https://other.invalid/v1/chat/completions', key: 'replacement-password' }
  expect(await session.set(changed)).toBe(true)
  expect([...data]).toEqual([[route, 'stored']])
  expect([...privateData.keys()]).toEqual([packet])
  const next = start()
  expect(await next.resolve()).toEqual(changed)
  expect(await next.address()).toEqual({ url: changed.url, model: changed.model })
  expect(await next.set('disabled')).toBe(true)
  expect(privateData.size).toBe(0)
  expect(await start().resolve()).toBeUndefined()
})

test('未读回完整连接时不报成功。新旧凭据和环境配置不能拼接或互相兜底', async () => {
  const { start, data, privateData, host, status } = vault()
  data.set(route, 'saved')
  privateData.set(password, 'old-password')
  expect(await start().resolve()).toBeUndefined()
  data.set(route, 'stored')
  data.set(legacy, endpoint)
  for (const raw of ['broken', JSON.stringify(endpoint), JSON.stringify({ ...config, url: 'http://test.invalid' })]) {
    privateData.set(packet, raw)
    expect(await start().resolve()).toBeUndefined()
    expect(await start().address()).toBeUndefined()
  }
  host.secrets.store = async () => {}
  expect(await start().set(config)).toBe(false)
  expect(data.get(route)).toBe('disabled')
  expect(status).toEqual([false])
  expect(privateData.has(password)).toBe(true)
  host.secrets.delete = async k => { if (k === password) throw Error('locked'); privateData.delete(k) }
  expect(await start().set('disabled')).toBe(false)
  expect(privateData.has(packet)).toBe(false)
  expect(await start().resolve()).toBeUndefined()
})

test('安全存储写入中停用，迟到的回读不能恢复已撤销的接口', async () => {
  const { start, status, privateData, revocations, host } = vault()
  let entered!: () => void, release!: () => void
  const started = new Promise<void>(r => { entered = r })
  const delayed = new Promise<void>(r => { release = r })
  host.secrets.store = async (k, value) => { entered(); await delayed; privateData.set(k, value) }
  const session = start()
  const pending = session.set(config)
  await started
  const disable = session.set('disabled')
  expect(revocations()).toBe(2)
  expect(await session.resolve()).toBeUndefined()
  release()
  expect(await pending).toBe(false)
  expect(await disable).toBe(true)
  expect(status).toEqual([false])
  expect(privateData.size).toBe(0)
  expect(await start().resolve()).toBeUndefined()
})

test('宿主丢弃来源选择或删除密钥失败时停用并明确返回失败，外部撤权即时生效', async () => {
  const { start, host, privateData, revocations } = vault()
  const session = start()
  expect(await session.set(config)).toBe(true)
  const remove = host.secrets.delete
  host.secrets.delete = async () => {}
  expect(await session.set('disabled')).toBe(false)
  expect(await session.resolve()).toBeUndefined()
  host.secrets.delete = remove
  expect(await session.set(config)).toBe(true)
  privateData.delete(packet)
  session.changed('unrelated')
  expect(revocations()).toBe(3)
  session.changed(packet)
  expect(revocations()).toBe(4)
  expect(await session.resolve()).toBeUndefined()
  expect(await session.set('disabled')).toBe(true)
  host.globalState.update = async () => {}
  expect(await session.set(config)).toBe(false)
  expect(await start().resolve()).toBeUndefined()
})
