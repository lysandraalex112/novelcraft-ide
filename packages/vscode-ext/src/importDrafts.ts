import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { resemblesCredential } from '../../core/src/authorPrivacy'
import { cardText, validBookName } from '../../core/src/bookStarter'
import { storyBranch } from '../../core/src/git'
import { isRecord } from '../../core/src/types'
import { loadWorkspaceEntries } from '../../core/src/workspace'
import type { BootstrapMode } from './importBootstrap'

type Draft = { name: string; kind: 'concept' | 'location' | 'character' | 'audit'; body: string }
export type ImportDraft = Draft & { id: string; branch: string; digest: string }
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const idPattern = /^[0-9a-f-]{36}$/
const normalize = (s: string) => s.normalize('NFC').trim().toLowerCase()
const invalid = /[\x00-\x1f\u007f\u202a-\u202e\u2066-\u2069]|<!--|(?:https?|command|file|vscode|javascript):/i

function validDraft(d: unknown): d is Draft {
  return isRecord(d) && typeof d.name === 'string' && d.name.length <= 80 && validBookName(d.name) &&
    !invalid.test(d.name) && (d.kind === 'concept' || d.kind === 'character' || d.kind === 'location' || d.kind === 'audit') &&
    typeof d.body === 'string' && !!d.body.trim() && d.body.length <= 1600 && !invalid.test(d.body) &&
    !resemblesCredential(d.body) && !resemblesCredential(d.name)
}

export function parseDrafts(text: string, mode: BootstrapMode): Draft[] | undefined {
  try {
    if (text.length > 20_000 || resemblesCredential(text)) return
    const value: unknown = JSON.parse(text)
    if (!isRecord(value) || Object.keys(value).length !== 1 || !Array.isArray(value.cards) || value.cards.length > 6) return
    const result: Draft[] = []
    for (const card of value.cards) {
      if (!validDraft(card) || Object.keys(card).length !== 3 || (card.kind === 'audit') !== (mode === 'audit')) return
      result.push(card)
    }
    return result
  } catch { return }
}

function safeDir(root: string, parts: string[], create = false): string | undefined {
  let dir = root
  if (!fs.lstatSync(root).isDirectory()) throw new Error('无效的书稿目录。')
  for (const part of parts) {
    dir = path.join(dir, part)
    let stat = fs.lstatSync(dir, { throwIfNoEntry: false })
    if (!stat) {
      if (!create) return
      fs.mkdirSync(dir)
      stat = fs.lstatSync(dir)
    }
    if (!stat.isDirectory()) throw new Error('请使用普通目录，不能把设定写入链接。')
  }
  return dir
}
const folder = ['.novel', 'drafts', 'world']
function readDraft(dir: string, branch: string, id: string): ImportDraft | undefined {
  if (!idPattern.test(id)) return
  const file = path.join(dir, id + '.json')
  try {
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 16_384) return
    const raw = fs.readFileSync(file, 'utf8')
    const value: unknown = JSON.parse(raw)
    if (isRecord(value) && value.id === id && value.branch === branch && validDraft(value)) {
      return { id, branch, name: value.name, kind: value.kind, body: value.body, digest: digest(raw) }
    }
  } catch { /* A damaged draft is never accepted or silently deleted. */ }
}

export function listDrafts(root: string, branch: string): ImportDraft[] {
  const dir = safeDir(root, folder)
  if (!dir) return []
  const drafts: ImportDraft[] = []
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith('.json')) continue
    const draft = readDraft(dir, branch, file.slice(0, -5))
    if (draft) drafts.push(draft)
  }
  return drafts.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
}

const identity = (d: Draft) => [d.kind, normalize(d.name), d.body.trim()].join('\n')
// A single import can yield thousands of batches. Remember what this run
// has already offered so a discarded item does not reappear in the next batch.
export function draftIdentities(root: string, branch: string) {
  return new Set(listDrafts(root, branch).map(identity))
}

export function saveDrafts(root: string, branch: string, drafts: Draft[], seen?: Set<string>) {
  if (!drafts.length || storyBranch(root) !== branch) return 0
  const dir = safeDir(root, folder, true)!
  const known = seen ?? draftIdentities(root, branch)
  let count = 0
  for (const draft of drafts) {
    if (!validDraft(draft) || known.has(identity(draft))) continue
    const id = randomUUID()
    const value = { id, branch, name: draft.name, kind: draft.kind, body: draft.body }
    fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 })
    known.add(identity(draft))
    count++
  }
  return count
}

export function changeDraft(root: string, before: ImportDraft, action: 'discard' | 'adopt' | 'edit', edit?: { name: string; body: string }) {
  const dir = safeDir(root, folder)
  const current = dir && readDraft(dir, before.branch, before.id)
  if (!dir || !current || current.digest !== before.digest || before.branch !== storyBranch(root)) {
    throw new Error('草稿或剧情线已有变化，请重新打开。')
  }
  const draft = { ...current, ...edit }
  const file = path.join(dir, current.id + '.json')
  if (action !== 'discard' && !validDraft(draft)) throw new Error('请使用简短标题和单段说明，移除链接、密钥与特殊指令。')
  if (action === 'adopt') {
    if (draft.kind === 'audit') throw new Error('核对项请在原文中自行斟酌，完成后标为已阅。')
    const taken = loadWorkspaceEntries(root).some(e => [e.name, ...(e.aliases ?? [])].some(s => normalize(s) === normalize(draft.name)))
    if (taken) throw new Error('已有同名设定或别名。请另取名字，或手动把有用的部分写入原卡。')
    const world = safeDir(root, ['world'], true)!
    const target = path.join(world, draft.name + '.md')
    if (fs.readdirSync(world).some(s => normalize(s) === normalize(path.basename(target)))) throw new Error('已有同名卡片，请改名后再试。')
    fs.writeFileSync(target, cardText(draft.kind, draft.name, draft.kind + '-' + randomUUID(), draft.body), { flag: 'wx' })
  } else if (action === 'edit') {
    // Write a new draft first. A failed edit never removes the previous text.
    if (identity(draft) === identity(current) && draft.name === current.name) return
    if (!saveDrafts(root, before.branch, [draft])) throw new Error('已存在相同的草稿。')
  }
  if (readDraft(dir, before.branch, before.id)?.digest === current.digest) fs.unlinkSync(file)
}
