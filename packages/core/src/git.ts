import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { isRecord, type BranchInfo, type SnapshotInfo } from './types'
import { parseYamlMap } from './yaml'

export function toPosixRelativePath(rootDir: string, targetPath: string): string {
  const rel = path.isAbsolute(targetPath) ? path.relative(rootDir, targetPath) : targetPath
  return rel.split(path.sep).join('/').replace(/^\/+/, '')
}

export type DocumentScope = { sourcePath: string; branch: string }

export function documentCacheKey(scope: DocumentScope) {
  const identity = JSON.stringify([scope.branch, path.posix.normalize(scope.sourcePath.replaceAll('\\', '/'))])
  return createHash('sha256').update(identity).digest('hex')
}

// Read HEAD without spawning a Git process for every editor update. Linked worktrees
// have a .git file containing the path of their private Git directory.
export function storyBranch(root: string): string | undefined {
  // Read the nearest worktree's HEAD, but keep all Git mutations scoped to isGitRepo(root).
  let owner = path.resolve(root)
  while (!fs.existsSync(path.join(owner, '.git'))) {
    const parent = path.dirname(owner)
    if (parent === owner) return 'main'
    owner = parent
  }
  let dir = path.join(owner, '.git')
  try {
    if (fs.statSync(dir).isFile()) {
      const ref = /^gitdir: (.+)$/.exec(fs.readFileSync(dir, 'utf8').trim())
      if (!ref) return
      dir = path.resolve(owner, ref[1])
    }
    const head = fs.readFileSync(path.join(dir, 'HEAD'), 'utf8').trim()
    const branch = /^ref: refs\/heads\/(.+)$/.exec(head)
    return branch?.[1] ?? (/^[a-f0-9]{40,64}$/i.test(head) ? 'HEAD:' + head : undefined)
  } catch {
    return
  }
}

export function chapterScope(root: string, sourcePath: string): DocumentScope {
  const branch = storyBranch(root)
  if (!branch) throw new Error('暂时无法确认当前剧情线，请等切换完成后重试。')
  return { sourcePath, branch }
}

function safeId(id: string): string {
  return id.replace(/[^A-Za-z0-9._-\u4e00-\u9fa5]/g, '_') || 'chapter'
}

// Some Windows extension hosts drop empty environment variables while preserving
// GIT_CONFIG_COUNT. Restore only an unambiguous reset before the *same* helper.
// Keep credential values, global Git config and the host process untouched.
export function gitProcessEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const count = Number(env.GIT_CONFIG_COUNT)
  if (!Number.isSafeInteger(count) || count < 2 || count > 4096) return env
  let copy: NodeJS.ProcessEnv | undefined
  for (let i = 0; i < count - 1; i++) {
    const key = env['GIT_CONFIG_KEY_' + i]
    if (!key || !/^credential(?:\..+)?\.helper$/i.test(key) || env['GIT_CONFIG_KEY_' + (i + 1)] !== key ||
        env['GIT_CONFIG_VALUE_' + i] !== undefined || !env['GIT_CONFIG_VALUE_' + (i + 1)]) continue
    copy ??= { ...env }
    copy['GIT_CONFIG_VALUE_' + i] = ''
  }
  return copy ?? env
}

function runGit(cwd: string, args: string[], input?: string): { ok: true; stdout: string } | { ok: false } {
  try {
    const stdout = execFileSync('git', args, {
      cwd,
      env: gitProcessEnv(),
      input,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    return { ok: true, stdout }
  } catch {
    return { ok: false }
  }
}

export function isGitRepo(cwd: string): boolean {
  // A book nested in another worktree must never stash, branch or write refs
  // in its parent. A Git worktree may use a .git file rather than a directory.
  if (!fs.existsSync(path.join(cwd, '.git'))) return false
  const res = runGit(cwd, ['rev-parse', '--show-toplevel'])
  return res.ok && path.relative(fs.realpathSync(cwd), res.stdout.trim()) === ''
}

function readBranchMetadata(cwd: string): Record<string, { displayName?: string; description?: string }> {
  const metaFile = path.join(cwd, '.novel', 'branches.yaml')
  try {
    if (!fs.existsSync(metaFile)) return {}
    const parsed = parseYamlMap(fs.readFileSync(metaFile, 'utf8'))
    const branches = isRecord(parsed.branches) ? parsed.branches : parsed
    const out: Record<string, { displayName?: string; description?: string }> = {}
    for (const [k, v] of Object.entries(branches)) {
      if (typeof v === 'string') {
        out[k] = { displayName: v }
      } else if (isRecord(v)) {
        out[k] = {
          displayName:
            typeof v.displayName === 'string'
              ? v.displayName
              : typeof v.name === 'string'
                ? v.name
                : undefined,
          description: typeof v.description === 'string' ? v.description : undefined,
        }
      }
    }
    return out
  } catch {
    return {}
  }
}

function writeBranchMetadata(
  cwd: string,
  branchName: string,
  displayName: string,
  description?: string,
): void {
  const dir = path.join(cwd, '.novel')
  const metaFile = path.join(dir, 'branches.yaml')
  const existing = readBranchMetadata(cwd)
  existing[branchName] = { displayName, description }
  fs.mkdirSync(dir, { recursive: true })
  const lines = ['branches:']
  for (const [key, val] of Object.entries(existing)) {
    lines.push(`  ${JSON.stringify(key)}:`)
    if (val.displayName) lines.push(`    displayName: ${JSON.stringify(val.displayName)}`)
    if (val.description) lines.push(`    description: ${JSON.stringify(val.description)}`)
  }
  fs.writeFileSync(metaFile, lines.join('\n') + '\n', 'utf8')
}

function humanizeBranchName(name: string, meta?: { displayName?: string }): string {
  if (meta?.displayName) return meta.displayName
  if (name === 'main' || name === 'master') return '主线'
  return name.replace(/^(?:story|draft|branch)\//, '支线 · ')
}

export function listBranches(cwd: string): BranchInfo[] {
  if (!isGitRepo(cwd)) {
    const name = storyBranch(cwd)
    if (!name) return []
    return [{ name, displayName: humanizeBranchName(name), current: true, isMain: name === 'main' || name === 'master' }]
  }
  const currentRes = runGit(
    cwd,
    [' symbolic-ref', '--short', 'HEAD'].map((s) => s.trim()),
  )
  const currentName = currentRes.ok ? currentRes.stdout.trim() : 'main'
  const listRes = runGit(cwd, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/'])
  const meta = readBranchMetadata(cwd)
  const names = listRes.ok
    ? listRes.stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
    : []
  if (!names.includes(currentName) && currentName) names.unshift(currentName)
  if (names.length === 0) names.push('main')

  return names.map((name) => ({
    name,
    displayName: humanizeBranchName(name, meta[name]),
    description: meta[name]?.description,
    current: name === currentName,
    isMain: name === 'main' || name === 'master',
  }))
}

export function readFileAtBranch(cwd: string, branch: string, relativeOrAbsPath: string): string | null {
  if (!isGitRepo(cwd)) return null
  const posixRel = toPosixRelativePath(cwd, relativeOrAbsPath)
  const res = runGit(cwd, ['show', `${branch}:${posixRel}`])
  return res.ok ? res.stdout : null
}

/**
 * Stores a hidden chapter snapshot directly in `.git/objects` under `refs/novel/<kind>/<chapterId>/<ts>`
 * (never polluting `git branch` or `.git/index`), with seamless disk fallback when Git is absent.
 */
export function saveChapterSnapshot(
  cwd: string,
  chapterId: string,
  content: string,
  kind: 'pre-ai' | 'manual' = 'manual',
  customLabel?: string,
  scope?: DocumentScope,
  useGit = true,
): SnapshotInfo {
  const now = new Date()
  const stamp = now.toISOString().replace(/[:.]/g, '-')
  const shortTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  const cleanChapter = scope ? documentCacheKey(scope) : safeId(chapterId)
  const id = `${kind}-${stamp}`
  const label = customLabel ?? (kind === 'pre-ai' ? `改前基线 (${shortTime})` : `手动快照 (${shortTime})`)

  // Always keep latest baseline cache on disk for instant editor startup recovery
  const baselineDir = path.join(cwd, '.novel', 'cache', 'last-baseline')
  fs.mkdirSync(baselineDir, { recursive: true })
  if (kind === 'pre-ai') {
    const target = path.join(baselineDir, cleanChapter + '.md')
    const tmp = path.join(baselineDir, randomUUID() + '.tmp')
    fs.writeFileSync(tmp, content, { flag: 'wx' })
    fs.renameSync(tmp, target)
  }

  if (useGit && isGitRepo(cwd)) {
    const hashRes = runGit(cwd, ['hash-object', '-w', '--stdin'], content)
    if (hashRes.ok) {
      const sha = hashRes.stdout.trim()
      const ref = `refs/novel/${kind}/${cleanChapter}/${stamp}`
      if (runGit(cwd, ['update-ref', ref, sha]).ok) {
        return {
          id,
          ref,
          chapterId,
          kind,
          timestamp: now.toISOString(),
          label,
        }
      }
    }
  }

  // Fallback to disk snapshot directory
  const snapDir = path.join(cwd, '.novel', 'cache', 'snapshots', cleanChapter)
  fs.mkdirSync(snapDir, { recursive: true })
  const filePath = path.join(snapDir, `${id}.md`)
  fs.writeFileSync(filePath, content, 'utf8')
  return {
    id,
    ref: `file:${toPosixRelativePath(cwd, filePath)}`,
    chapterId,
    kind,
    timestamp: now.toISOString(),
    label,
  }
}

export function listChapterSnapshots(cwd: string, chapterId: string, scope?: DocumentScope): SnapshotInfo[] {
  const cleanChapter = scope ? documentCacheKey(scope) : safeId(chapterId)
  const out: SnapshotInfo[] = []

  if (isGitRepo(cwd)) {
    for (const kind of ['pre-ai', 'manual'] as const) {
      const prefix = `refs/novel/${kind}/${cleanChapter}/`
      const res = runGit(cwd, ['for-each-ref', '--format=%(refname)', prefix])
      if (!res.ok) continue
      for (const ref of res.stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)) {
        const stamp = ref.slice(prefix.length)
        const isoGuess = stamp.replace(/T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, 'T$1:$2:$3.$4Z')
        const hm = stamp.match(/T(\d{2})-(\d{2})/)
        const timeText = hm ? `${hm[1]}:${hm[2]}` : stamp.slice(0, 16)
        out.push({
          id: `${kind}-${stamp}`,
          ref,
          chapterId,
          kind,
          timestamp: isoGuess,
          label: kind === 'pre-ai' ? `改前基线 (${timeText})` : `历史快照 (${timeText})`,
        })
      }
    }
  }

  const snapDir = path.join(cwd, '.novel', 'cache', 'snapshots', cleanChapter)
  if (fs.existsSync(snapDir)) {
    for (const file of fs.readdirSync(snapDir)) {
      if (!file.endsWith('.md')) continue
      const id = file.slice(0, -3)
      const kind: 'pre-ai' | 'manual' = id.startsWith('pre-ai-') ? 'pre-ai' : 'manual'
      const stamp = id.replace(/^(?:pre-ai|manual)-/, '')
      const hm = stamp.match(/T(\d{2})-(\d{2})/)
      const timeText = hm ? `${hm[1]}:${hm[2]}` : stamp.slice(0, 16)
      out.push({
        id,
        ref: `file:${toPosixRelativePath(cwd, path.join(snapDir, file))}`,
        chapterId,
        kind,
        timestamp: stamp,
        label: kind === 'pre-ai' ? `改前基线 (${timeText})` : `历史快照 (${timeText})`,
      })
    }
  }

  out.sort((a, b) => b.timestamp.localeCompare(a.timestamp))
  return out
}

export function readSnapshotContent(cwd: string, ref: string): string | null {
  if (ref.startsWith('file:')) {
    const abs = path.join(cwd, ...ref.slice(5).split('/'))
    return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null
  }
  if (!isGitRepo(cwd)) return null
  const res = runGit(cwd, ['cat-file', '-p', ref])
  return res.ok ? res.stdout : null
}

export function createParallelBranch(
  cwd: string,
  slug: string,
  displayName: string,
  description?: string,
): { ok: boolean; branchName?: string; message: string } {
  if (!isGitRepo(cwd)) {
    return { ok: false, message: '当前书稿目录尚未启用版本仓库，请先初始化工程仓库。' }
  }
  const cleanSlug = slug
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9._-]/g, '')
  if (!cleanSlug) {
    return { ok: false, message: '分支代号仅支持字母、数字与短横线。' }
  }
  const branchName = cleanSlug.includes('/') ? cleanSlug : `story/${cleanSlug}`
  const res = runGit(cwd, ['branch', branchName])
  if (!res.ok) {
    return { ok: false, message: '未能创建平行分支（请确认至少已有一次基础提交且名称未重复）。' }
  }
  writeBranchMetadata(cwd, branchName, displayName || cleanSlug, description)
  return { ok: true, branchName, message: `已创建平行分支「${displayName || branchName}」` }
}

export function switchParallelBranch(cwd: string, targetBranch: string): { ok: boolean; message: string } {
  if (!isGitRepo(cwd)) {
    return { ok: false, message: '当前书稿目录尚未启用版本仓库。' }
  }
  if (!listBranches(cwd).some((b) => b.name === targetBranch) || targetBranch.startsWith('-'))
    return { ok: false, message: '请从本书已有的剧情线中选择。' }
  const curRes = runGit(cwd, ['symbolic-ref', '--short', 'HEAD'])
  const curBranch = curRes.ok ? curRes.stdout.trim() : ''
  if (curBranch === targetBranch) {
    return { ok: true, message: '已在目标分支上。' }
  }

  const statusRes = runGit(cwd, ['status', '--porcelain'])
  if (!curBranch || !statusRes.ok) return { ok: false, message: '未能确认当前书稿状态，已取消切换。' }
  const dirty = statusRes.stdout.trim().length > 0
  const stashTag = `novelcraft-auto:${curBranch}`
  if (dirty) {
    const stashRes = runGit(cwd, ['stash', 'push', '-u', '-m', stashTag])
    if (!stashRes.ok) {
      return { ok: false, message: '未能暂存当前未提交改动，已中止切换以保护原稿。' }
    }
  }

  const checkoutRes = runGit(cwd, ['checkout', targetBranch])
  if (!checkoutRes.ok) {
    if (dirty && !runGit(cwd, ['stash', 'pop', '--index']).ok)
      return { ok: false, message: '切换未完成，草稿仍在版本仓库的暂存记录中，请检查冲突。' }
    return { ok: false, message: `无法切换到分支「${targetBranch}」，原稿已完整保留。` }
  }

  // Auto-restore any previously auto-stashed work for targetBranch
  const stashList = runGit(cwd, ['stash', 'list', '--format=%gd:%s'])
  if (stashList.ok) {
    const targetTag = `novelcraft-auto:${targetBranch}`
    const line = stashList.stdout.split(/\r?\n/).find((l) => l.endsWith(': ' + targetTag))
    if (line) {
      const ref = line.split(':')[0]
      if (ref && !runGit(cwd, ['stash', 'pop', '--index', ref]).ok)
        return { ok: false, message: '已切换剧情线，但草稿恢复有冲突。暂存记录仍保留，请先核对。' }
    }
  }

  return { ok: true, message: `已切换至「${targetBranch}」` }
}

export function initializeStoryHistory(root: string, files: string[]) {
  if (fs.existsSync(path.join(root, '.git'))) return false
  return (
    runGit(root, ['init', '-b', 'main']).ok &&
    runGit(root, ['add', '--', ...files]).ok &&
    runGit(root, [
      '-c',
      'user.name=墨枢',
      '-c',
      'user.email=novelcraft@localhost',
      'commit',
      '-m',
      '建立书稿',
    ]).ok
  )
}
