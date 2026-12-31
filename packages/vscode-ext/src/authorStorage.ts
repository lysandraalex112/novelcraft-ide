import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import type { StoragePresetOption } from '../../shared/importProtocol'
import {
  hydrateLegacyAuthorProfile, isAuthorProfile, newAuthorDefaults, type AuthorProfile, type AuthorDefaults, type AuthorPaths,
} from '../../shared/authorProfile'

// Desktop extension hosts may expose local profile storage through vscode-userdata.
export function localProfileDirectory(
  uri: { scheme: string; fsPath: string; authority?: string } | undefined, remote?: string,
): string | undefined {
  if (!uri || remote || uri.authority || !['file', 'vscode-userdata'].includes(uri.scheme)) return
  if (path.isAbsolute(uri.fsPath) && !/^[\\\\/]{2}/.test(uri.fsPath)) return path.normalize(uri.fsPath)
}

export type ProfileSnapshot = { profile: AuthorProfile; saved: boolean; readOnly?: string }

export function initialProfile(shelf = ''): AuthorProfile {
  return {
    schema: 1, revision: 'initial', defaults: newAuthorDefaults('focus'),
    paths: { shelf, simulator: '', exchange: '' },
  }
}

const damaged = '本机写作档案不完整或由更新版本创建，已保留原文件。请检查扩展全局存储中的 author-profile.json。'
const busy = '其他窗口正在保存写作设置。请稍后再试，或检查全局存储中的 author-profile.json.lock。'

export function readAuthorProfile(dir: string | undefined, shelf?: string): ProfileSnapshot {
  const empty = { profile: initialProfile(shelf), saved: false }
  if (!dir) return { ...empty, readOnly: '本机存储不可用，请在本地窗口使用写作设置。' }
  try {
    const file = path.join(dir, 'author-profile.json')
    const stat = fs.lstatSync(file, { throwIfNoEntry: false })
    if (!stat) return empty
    if (!stat.isFile() || stat.size > 65536) return { ...empty, readOnly: damaged }
    const raw: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    const profile = hydrateLegacyAuthorProfile(raw)
    if (!profile || profile.revision === 'initial' ||
        !Object.values(profile.paths).every(p => !p || path.isAbsolute(p))) {
      return { ...empty, readOnly: damaged }
    }
    return { profile, saved: true }
  } catch {
    return { ...empty, readOnly: damaged }
  }
}

// Serialize the read/compare/replace across windows. A crashed writer's lock is never stolen.
export function saveAuthorProfile(
  dir: string | undefined, expected: string, defaults: AuthorDefaults, paths: AuthorPaths,
): { ok: true; profile: AuthorProfile } | { ok: false; message: string } {
  const profile: AuthorProfile = { schema: 1, revision: randomBytes(16).toString('hex'), defaults, paths }
  if (!dir || !isAuthorProfile(profile) || !Object.values(paths).every(p => !p || path.isAbsolute(p))) {
    return { ok: false, message: '请检查写作设置与本机位置，密钥只能填在宿主密码框。' }
  }
  const dest = path.join(dir, 'author-profile.json')
  const temp = dest + '.' + profile.revision + '.tmp'
  const lock = dest + '.lock'
  let held = false
  let created = false
  try {
    fs.mkdirSync(dir, { recursive: true })
    try {
      fs.closeSync(fs.openSync(lock, 'wx', 0o600))
      held = true
    } catch {
      if (fs.existsSync(lock)) return { ok: false, message: busy }
      throw new Error()
    }
    const existing = readAuthorProfile(dir)
    if (existing.readOnly) return { ok: false, message: existing.readOnly }
    if (existing.profile.revision !== expected) {
      return { ok: false, message: '其他窗口已更新写作设置。请先保留你的修改，再重新打开设置核对。' }
    }
    const fd = fs.openSync(temp, 'wx', 0o600)
    created = true
    try {
      fs.writeFileSync(fd, JSON.stringify(profile, null, 2) + '\n', 'utf8')
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    fs.renameSync(temp, dest)
    created = false
    return { ok: true, profile }
  } catch {
    return { ok: false, message: '未能保存写作设置。请检查本机存储位置和可用空间。' }
  } finally {
    if (created) try { fs.unlinkSync(temp) } catch { /* never remove another writer's file */ }
    if (held) try { fs.unlinkSync(lock) } catch { /* report a remaining lock on the next save */ }
  }
}

type DiskProbe = {
  platform?: NodeJS.Platform
  home?: string
  systemDrive?: string
  volumes?: string[]
  available?: (folder: string) => boolean
}

function writable(folder: string): boolean {
  try {
    // Documents itself need not exist yet. No probe files or directories are created.
    let p = folder
    while (!fs.lstatSync(p, { throwIfNoEntry: false })) {
      const parent = path.dirname(p)
      if (p === parent || p === '/Volumes') return false
      p = parent
    }
    if (!fs.lstatSync(p).isDirectory()) return false
    fs.accessSync(p, fs.constants.W_OK)
    const stats = fs.statfsSync(p)
    return stats.bavail * stats.bsize >= 64 * 1024 * 1024
  } catch { return false }
}

function externalVolumes() {
  try {
    return fs.readdirSync('/Volumes', { withFileTypes: true })
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
      .map(entry => entry.name)
  } catch { return [] }
}

export function storagePresets(probe: DiskProbe = {}): StoragePresetOption[] {
  const platform = probe.platform ?? process.platform
  const home = probe.home ?? os.homedir()
  const native = platform === 'win32' ? path.win32 : path.posix
  const available = probe.available ?? writable
  const result: StoragePresetOption[] = []
  function offer(id: string, label: string, parent: string) {
    if (!native.isAbsolute(parent) || /^[\\/]{2}/.test(parent) || /[\x00-\x1f]/.test(parent)) return
    const location = native.join(parent, '墨枢书柜')
    if (available(location)) result.push({ id, label, path: location })
  }
  if (platform === 'win32') {
    const system = (probe.systemDrive ?? process.env.SystemDrive ?? 'C:').slice(0, 2).toUpperCase()
    for (const drive of 'DEFGHIJKLMNOPQRSTUVWXYZ') {
      if (drive + ':' === system) continue
      offer('disk-' + drive.toLowerCase(), drive + ' 盘 · 独立数据盘', drive + ':\\')
      if (result.length) break
    }
  }
  offer('documents', platform === 'darwin' ? 'Mac 文稿' : '个人文稿', native.join(home, 'Documents'))
  if (platform === 'darwin') {
    const volumes = probe.volumes ?? externalVolumes()
    for (const [index, name] of volumes.entries()) {
      if (!name || name.startsWith('.') || native.basename(name) !== name) continue
      offer('volume-' + index, '外置卷 · ' + name, native.join('/Volumes', name))
    }
  }
  return result
}
