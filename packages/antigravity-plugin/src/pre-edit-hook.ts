import fs from 'node:fs'
import path from 'node:path'
import {
  chapterFromText, chapterForAssistant, isBranchCompatible, storyBranch,
  chapterScope,
  findBookRootFromFile,
  toPosixRelativePath,
  isRecord, isWorkspaceChapter,
  saveChapterSnapshot,
  lintChapter,
  loadLexiconConfig,
  loadWorkspaceEntries,
  writeAgentActivity,
} from '../../core/src/index'

function extractTargetPath(args: Record<string, unknown>): string | undefined {
  for (const key of ['Path', 'TargetFile', 'path', 'file_path', 'filePath']) {
    if (typeof args[key] === 'string' && args[key].trim()) return args[key].trim()
  }
  return undefined
}

function findBookRoot(targetFile: string, workspacePaths: string[]): string | undefined {
  return findBookRootFromFile(targetFile, workspacePaths)
}

async function main() {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
  }
  const rawInput = Buffer.concat(chunks).toString('utf8').trim()
  if (!rawInput) {
    process.stdout.write(JSON.stringify({ decision: 'allow' }))
    return
  }

  let response: Record<string, unknown> = {}
  try {
    const payload = JSON.parse(rawInput) as unknown
    if (isRecord(payload) && isRecord(payload.toolCall) && isRecord(payload.toolCall.args)) {
      const after = payload.hookEventName === 'PostToolUse'
      if (!after) response = { decision: 'allow' }
      const targetPath = payload.error ? undefined : extractTargetPath(payload.toolCall.args)
      const workspaces = Array.isArray(payload.workspacePaths)
        ? payload.workspacePaths.filter((w): w is string => typeof w === 'string')
        : typeof payload.cwd === 'string'
          ? [payload.cwd]
          : []

      if (targetPath) {
        const absTarget = path.isAbsolute(targetPath)
          ? targetPath
          : workspaces[0]
            ? path.resolve(workspaces[0], targetPath)
            : path.resolve(targetPath)

        if (/\.(md|markdown)$/i.test(absTarget) && fs.existsSync(absTarget)) {
          const rootDir = findBookRoot(absTarget, workspaces)
          if (rootDir && isWorkspaceChapter(rootDir, toPosixRelativePath(rootDir, absTarget))) {
            const content = fs.readFileSync(absTarget, 'utf8')
            const stem = path.basename(absTarget, path.extname(absTarget))
            const ch = chapterFromText(content, stem)
            if (after) {
              writeAgentActivity(rootDir, {
                status: 'idle',
                tool: 'edit',
                chapterPath: toPosixRelativePath(rootDir, absTarget),
              })
              const branch = storyBranch(rootDir)
              const entries = loadWorkspaceEntries(rootDir).filter(e => isBranchCompatible(e.branch, branch))
              const diagnostics = lintChapter(chapterForAssistant(ch), entries, loadLexiconConfig(rootDir))
                .filter((d) => d.severity !== 'info')
                .slice(0, 6)
              if (diagnostics.length && typeof payload.result === 'string') {
                const report = diagnostics.map((d) => '第' + (d.line + 1) + '段 · ' + d.title).join('，')
                response = {
                  overwriteResult: payload.result + '\n墨枢校对建议：' + report + '。请按原文复核。',
                }
              }
            } else {
              const relPath = toPosixRelativePath(rootDir, absTarget)
              writeAgentActivity(rootDir, {
                status: 'editing',
                tool: 'edit',
                chapterPath: relPath,
                message: '正在改写章节',
              })
              const scope = chapterScope(rootDir, relPath)
              saveChapterSnapshot(rootDir, ch.id, content, 'pre-ai', undefined, scope)
            }
          }
        }
      }
    }
  } catch {
    // Always fail open so editor tool calls are never blocked
  }

  process.stdout.write(JSON.stringify(response))
}

void main()
