import path from 'node:path'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import type { Readable } from 'node:stream'

type ZipWriter = { addFile(src: string, name: string): void; outputStream: Readable; end(): void }
const { ZipFile } = require('yazl') as { ZipFile: new () => ZipWriter }
const root = path.resolve(import.meta.dir, '..')
const source = path.join(root, 'packages', 'antigravity-plugin')
const dest = path.join(root, 'design',
  process.argv.includes('--preview') ? 'novelcraft-agent-0.9.0-preview.21.zip' : 'novelcraft-agent.zip',
)
const zip = new ZipFile()
const paths = [
  'plugin.json',
  'hooks.json',
  'mcp_config.json',
  'dist/mcp-server.cjs',
  'dist/pre-edit-hook.cjs',
]
for (const area of ['assets', 'rules', 'agents', 'skills']) {
  for (const file of new Bun.Glob('**/*').scanSync({ cwd: path.join(source, area), onlyFiles: true })) {
    paths.push(path.join(area, file))
  }
}
for (const file of paths.sort()) zip.addFile(path.join(source, file), file.split(path.sep).join('/'))
const writing = pipeline(zip.outputStream, createWriteStream(dest))
zip.end()
await writing
console.log('已打包墨枢配套插件', dest)
