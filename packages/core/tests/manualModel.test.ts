import { expect, test } from 'bun:test'
import { manualModel, requestCandidateWithStatus, deepSeekFlash, usageNote } from '../src'

test('保存配置前拒绝把密钥填进模型名或请求地址', () => {
  const key = 'sk-' + 'x'.repeat(20)
  const normal = { NOVELCRAFT_API_KEY: key, NOVELCRAFT_CHAT_URL: 'https://example.invalid/chat', NOVELCRAFT_MODEL: 'flash' }
  expect(manualModel(normal)?.model).toBe('flash')
  expect(manualModel({ ...normal, NOVELCRAFT_MODEL: key })).toBeUndefined()
  expect(manualModel({ ...normal, NOVELCRAFT_CHAT_URL: normal.NOVELCRAFT_CHAT_URL + '/' + key })).toBeUndefined()
  expect(manualModel({ ...normal, NOVELCRAFT_CHAT_URL: normal.NOVELCRAFT_CHAT_URL + '/sk%2D' + 'a'.repeat(34) })).toBeUndefined()
})

test('M3 自配接口 7 类状态与脱敏边界校验', async () => {
  const config = manualModel({
    NOVELCRAFT_CHAT_URL: 'https://example.invalid/v1/chat/completions',
    NOVELCRAFT_API_KEY: 'sk-synthetic-secret-value',
    NOVELCRAFT_MODEL: 'test-model',
  })!

  const active = new AbortController()
  expect((await requestCandidateWithStatus(config, '材料', false, active.signal)).errorCategory).toBe('unauthorized')

  const aborted = new AbortController()
  aborted.abort()
  expect((await requestCandidateWithStatus(config, '材料', true, aborted.signal)).errorCategory).toBe('aborted')

  expect(
    (
      await requestCandidateWithStatus(config, '材料', true, active.signal, async () =>
        new Response('secret provider stack', { status: 502 }),
      )
    ).errorCategory,
  ).toBe('http_error')

  expect(
    (
      await requestCandidateWithStatus(config, '材料', true, active.signal, async () => {
        throw new Error('leaky ' + config.key)
      })
    ).errorCategory,
  ).toBe('network_error')

  expect(
    (
      await requestCandidateWithStatus(config, '材料', true, active.signal, async () =>
        Response.json({ choices: [{ finish_reason: 'length', message: { content: '截断' } }] }),
      )
    ).errorCategory,
  ).toBe('truncated')

  expect(
    (
      await requestCandidateWithStatus(config, '材料', true, active.signal, async () =>
        Response.json({ choices: [{ finish_reason: 'stop', message: { content: '泄露 ' + config.key } }] }),
      )
    ).errorCategory,
  ).toBe('key_leak')

  expect(
    (
      await requestCandidateWithStatus(config, '材料', true, active.signal, async () =>
        Response.json({ choices: [{ finish_reason: 'stop', message: { content: '多行\n输出' } }] }),
      )
    ).errorCategory,
  ).toBe('invalid_response')

  expect(
    await requestCandidateWithStatus(config, '材料', true, active.signal, async () =>
      Response.json({ choices: [{ finish_reason: 'stop', message: { content: '合格候选。' } }] }),
    ),
  ).toEqual({ text: '合格候选。' })
})

test('Flash 专用入口限定官方地址，不混用其他接口凭据，用量缺项不补零', async () => {
  const cfg = deepSeekFlash({DEEPSEEK_API_KEY:'test-only', NOVELCRAFT_CHAT_URL:'https://example.invalid/'})!
  expect(cfg.url).toBe('https://api.deepseek.com/chat/completions')
  expect(cfg.model).toBe('deepseek-flash')
  expect(deepSeekFlash({NOVELCRAFT_API_KEY:'other'})).toBeUndefined()
  const measure = async (details: Record<string, unknown>) => (await requestCandidateWithStatus(
    cfg, '核对', true, new AbortController().signal,
    async () => Response.json({choices:[{finish_reason:'stop',message:{content:'候选。'}}],
      usage:{prompt_tokens:120,completion_tokens:31,...details}}),
  )).usage
  expect(await measure({prompt_cache_hit_tokens:0})).toEqual({input:120,output:31,cached:0})
  expect((await measure({prompt_tokens_details:{cached_tokens:64}}))?.cached).toBe(64)
  expect(usageNote(await measure({prompt_cache_hit_tokens:125}),1300)).toContain('缓存命中 未知')
  expect(await measure({prompt_tokens:'test-only'})).toBeUndefined()
  expect(usageNote(undefined,1200)).toContain('未报告用量')
})
