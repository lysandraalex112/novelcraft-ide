// A local HTTPS double for IDE smoke tests. Temporary public certificate only.
// Start the *isolated test hosts* with NODE_EXTRA_CA_CERTS set to its cert.pem,
// http.fetchAdditionalSupport=false and http.proxySupport="off" (use Node TLS).
// Never install this test certificate or change the host's TLS verification.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const https = require('node:https')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-https-'))
const cert = path.join(dir, 'cert.pem')
const key = execFileSync(process.env.NC_TEST_OPENSSL || 'openssl', [
  'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
  '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', '-', '-out', cert,
], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
const records = []
const server = https.createServer({ key, cert: fs.readFileSync(cert) }, async (req, res) => {
  try {
    if (req.method !== 'POST' || req.url !== '/fixture/chat/completions') throw Error()
    let raw = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      raw += chunk
      if (raw.length > 65536) throw Error()
    }
    const { messages, model, stream, max_tokens: limit } = JSON.parse(raw)
    if (!['smoke-vs', 'smoke-ag'].includes(model) || req.headers.authorization !== 'Bearer placeholder-' + model ||
        stream !== false || limit !== 2048 || messages?.length !== 2 || messages[0].role !== 'system' || messages[1].role !== 'user') throw Error()
    const prompt = messages[1].content
    const connectionTest = prompt === '请只回复：就绪'
    if ((!connectionTest && !prompt.includes('河灯照海。')) || /写作与体例准则|江边灯|核心概念|@note:|placeholder-/.test(prompt)) throw Error()
    // Allow only the synthetic migration passages. Never record prompts, headers or keys.
    const migration = prompt.startsWith('仅根据正文粗提') || prompt.startsWith('对照旧设定与近期正文')
    const audit = prompt.startsWith('对照旧设定与近期正文')
    if (migration && (!prompt.includes('江岸稍明。') || /题下注|校样勿发|不入模型|暗记字样|私存|\.novel|\\Users\\/.test(prompt) ||
      (audit && (!prompt.includes('纸鸢是白色') || !prompt.includes('渡口相遇'))))) throw Error()
    const event = { model, ...(migration ? { migration: audit ? 'audit' : 'extract' } : {}), previewSha256: createHash('sha256').update(prompt).digest('hex'), state: 'received' }
    records.push(event)
    const save = () => fs.writeFileSync(path.join(dir, 'observations.json'), JSON.stringify(records))
    save()
    res.once('close', () => { if (!res.writableEnded) { event.state = 'aborted'; save() } })
    setTimeout(() => {
      if (res.destroyed) return
      event.state = 'returned'
      save()
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: connectionTest ? '就绪' : migration
          ? JSON.stringify({ cards: [audit
            ? { name: '纸鸢颜色', kind: 'audit', body: '旧设定记为白色，新章写成青色。' }
            : { name: '江岸', kind: 'location', body: '河灯照海的渡口。' }] })
          : '河灯照岸。' } }],
        usage: { prompt_tokens: 97, completion_tokens: 6, prompt_cache_hit_tokens: 11 },
      }))
    }, connectionTest ? 120 : migration ? 6000 : 3500)
  } catch {
    res.writeHead(400)
    res.end()
  }
})
key.fill(0)
server.listen(0, '127.0.0.1', () => {
  const address = 'https://127.0.0.1:' + server.address().port + '/fixture/chat/completions'
  fs.writeFileSync(path.join(dir, 'url.txt'), address)
  console.log(path.basename(dir))
})
const stop = () => { server.close(); server.closeAllConnections() }
setTimeout(stop, 20 * 60 * 1000).unref()
process.stdin.once('data', stop)
