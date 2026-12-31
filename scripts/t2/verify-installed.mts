import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { checkPluginPrivacy } from '../../packages/antigravity-plugin/tests/privacyProbe.ts'
import { isRecord } from '../../packages/core/src/types.ts'

const built = path.resolve(import.meta.dir,'../../packages/antigravity-plugin/dist')
const archive=process.argv.includes('--preview-archive')
const installed = archive?path.resolve(import.meta.dir,'../../tmp/a1-review-plugin/dist'):
  path.join(os.homedir(),'.gemini','config','plugins','novelcraft','dist')
const temp = fs.realpathSync.native(os.tmpdir())
const fixture = fs.mkdtempSync(path.join(temp,'nc-installed-'))
const env: NodeJS.ProcessEnv = {}
for (const key of ['PATH','SystemRoot','WINDIR','TEMP','TMP','TMPDIR','LANG']) {
  if (process.env[key]) env[key] = process.env[key]
}
try {
  const targets = ['mcp-server','pre-edit-hook'] as const
  const hashes = targets.map(name=>{
    const file = name+'.cjs'
    const binary = fs.readFileSync(path.join(installed,file))
    assert(binary.equals(fs.readFileSync(path.join(built,file))), '本机插件与构建产物不同，未运行该插件')
    return {file,sha256:createHash('sha256').update(binary).digest('hex')}
  })
  function run(name:typeof targets[number],input:string) {
    return execFileSync('node',[path.join(installed,name+'.cjs')],{
      input,encoding:'utf8',cwd:fixture,env,windowsHide:true,timeout:15000,stdio:'pipe',
    })
  }
  const listing:unknown = JSON.parse(run('mcp-server', JSON.stringify({jsonrpc:'2.0',id:0,method:'tools/list'})+'\n'))
  assert(isRecord(listing) && isRecord(listing.result) && Array.isArray(listing.result.tools),'无工具清单')
  const tools=listing.result.tools.map((t:unknown)=>isRecord(t) ? t.name : undefined)
  assert(tools.includes('novel_check_revision_task') && tools.includes('novel_submit_revision_result'),'缺少订阅工单工具')
  const checks = checkPluginPrivacy(fixture,run)
  if(archive) assert(tools.includes('novel_trace_evidence') && tools.length===17)
  console.log(JSON.stringify({installed:!archive,extractedPreview:archive,hashes,tools:tools.length,...checks}))
} catch (error) {
  // Do not echo child process stderr, tool output or personal paths.
  console.error(error instanceof assert.AssertionError ? error.message :
    '本机插件复验未完成。请核对构建产物、安装路径和 Node 可用性。')
  process.exitCode=1
} finally {
  const actual=fs.realpathSync.native(fixture)
  if (path.dirname(actual)===temp && path.basename(actual).startsWith('nc-installed-') && actual===fixture) {
    fs.rmSync(actual,{recursive:true,force:true})
  }
}
