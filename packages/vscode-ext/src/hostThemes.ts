import fs from 'node:fs'
import path from 'node:path'
import * as vscode from 'vscode'
import type { AuthorLayout, IdeThemeOption } from '../../shared/authorProfile'

const BUILTIN_LABELS: Record<string, string> = {
  'Default Dark Modern': '默认深色 Modern',
  'Default Dark+': '默认深色 Dark+',
  'Default Light Modern': '默认浅色 Modern',
  'Default Light+': '默认浅色 Light+',
  'Visual Studio Dark': 'Visual Studio 深色',
  'Visual Studio Light': 'Visual Studio 浅色',
  'Default High Contrast': '高对比深色',
  'Default High Contrast Light': '高对比浅色',
  'Quiet Light': 'Quiet Light（柔白）',
  'Solarized Light': 'Solarized 浅色',
  'Solarized Dark': 'Solarized 深色',
  'Monokai': 'Monokai（经典暖暗）',
  'Monokai Dimmed': 'Monokai Dimmed（柔暗）',
  'Abyss': 'Abyss（深海蓝）',
  'Kimbie Dark': 'Kimbie Dark（暖棕暗）',
  'Tomorrow Night Blue': 'Tomorrow Night Blue',
  'Red': 'Red（绛红）',
  "SynthWave '84": "SynthWave '84",
  'Tokyo Night': 'Tokyo Night（夜色）',
  'Tokyo Night Storm': 'Tokyo Night Storm',
  'Tokyo Night Light': 'Tokyo Night 浅色',
}

const FALLBACK_THEMES: IdeThemeOption[] = [
  { id: 'Default Dark Modern', label: '默认深色 Modern', kind: 'dark', bg: '#1f1f1f', fg: '#cccccc', side: '#181818', accent: '#0078d4' },
  { id: 'Default Light Modern', label: '默认浅色 Modern', kind: 'light', bg: '#ffffff', fg: '#3b3b3b', side: '#f8f8f8', accent: '#005fb8' },
  { id: 'Quiet Light', label: 'Quiet Light（柔白）', kind: 'light', bg: '#f5f5f5', fg: '#333333', side: '#ededf5', accent: '#4b69c6' },
  { id: 'Solarized Light', label: 'Solarized 浅色', kind: 'light', bg: '#fdf6e3', fg: '#586e75', side: '#eee8d5', accent: '#268bd2' },
  { id: 'Solarized Dark', label: 'Solarized 深色', kind: 'dark', bg: '#002b36', fg: '#839496', side: '#073642', accent: '#268bd2' },
  { id: 'Monokai', label: 'Monokai（经典暖暗）', kind: 'dark', bg: '#272822', fg: '#f8f8f2', side: '#1e1f1c', accent: '#e6db74' },
]

function themeKindOf(uiTheme: unknown): 'dark' | 'light' | 'hc' {
  if (uiTheme === 'vs') return 'light'
  if (uiTheme === 'hc-black' || uiTheme === 'hc-light') return 'hc'
  return 'dark'
}

// Fast JSONC stripper for reading color tokens from VS Code / Antigravity theme files.
function extractColor(raw: string, key: string): string | undefined {
  const escaped = key.replace(/\./g, '\\.')
  const match = new RegExp(`"${escaped}"\\s*:\\s*"(#[0-9a-fA-F]{3,8})"`).exec(raw)
  return match?.[1]
}

function readThemePalette(extensionPath: string | undefined, relPath: unknown): Pick<IdeThemeOption, 'bg' | 'fg' | 'side' | 'accent'> {
  if (!extensionPath || typeof relPath !== 'string' || !relPath.trim()) return {}
  try {
    if (path.isAbsolute(relPath)) return {}
    const resolved = path.resolve(extensionPath, relPath)
    const inside = (base: string, file: string) => {
      const relative = path.relative(base, file)
      return relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)
    }
    if (!inside(path.resolve(extensionPath), resolved) ||
        !inside(fs.realpathSync(extensionPath), fs.realpathSync(resolved))) return {}
    const stat = fs.lstatSync(resolved, { throwIfNoEntry: false })
    if (!stat || !stat.isFile() || stat.size > 512 * 1024) return {}
    const raw = fs.readFileSync(resolved, 'utf8')
    return {
      bg: extractColor(raw, 'editor.background'),
      fg: extractColor(raw, 'editor.foreground'),
      side: extractColor(raw, 'sideBar.background') ?? extractColor(raw, 'activityBar.background'),
      accent: extractColor(raw, 'button.background') ?? extractColor(raw, 'textLink.foreground') ?? extractColor(raw, 'focusBorder'),
    }
  } catch {
    return {}
  }
}

export function discoverInstalledIdeThemes(): IdeThemeOption[] {
  const all = (vscode.extensions as { all?: ReadonlyArray<{ extensionPath?: string; packageJSON?: unknown }> } | undefined)?.all
  if (!all?.length) return FALLBACK_THEMES
  const found: IdeThemeOption[] = []
  const seen = new Set<string>()
  for (const ext of all) {
    const pkg = ext.packageJSON as { contributes?: { themes?: unknown[] } } | undefined
    const themes = pkg?.contributes?.themes
    if (!Array.isArray(themes)) continue
    for (const item of themes) {
      if (!item || typeof item !== 'object') continue
      const t = item as { id?: unknown; label?: unknown; uiTheme?: unknown; path?: unknown }
      const rawLabel = typeof t.label === 'string' ? t.label : ''
      const id = typeof t.id === 'string' && t.id.trim()
        ? t.id.trim()
        : rawLabel && !rawLabel.startsWith('%') ? rawLabel.trim() : ''
      if (!id || id.length > 160 || /[\u0000-\u001f]/.test(id) || seen.has(id)) continue
      seen.add(id)
      const label = Object.hasOwn(BUILTIN_LABELS, id) ? BUILTIN_LABELS[id] :
        rawLabel && !rawLabel.startsWith('%') && rawLabel.length <= 160 && !/[\u0000-\u001f]/.test(rawLabel) ? rawLabel : id
      const palette = readThemePalette(ext.extensionPath, t.path)
      found.push({
        id,
        label,
        kind: themeKindOf(t.uiTheme),
        ...palette,
      })
    }
  }
  if (!found.length) return FALLBACK_THEMES
  const order = { dark: 0, light: 1, hc: 2 }
  found.sort((a, b) => {
    const kindDiff = order[a.kind] - order[b.kind]
    if (kindDiff !== 0) return kindDiff
    const aCommon = Number(a.id in BUILTIN_LABELS)
    const bCommon = Number(b.id in BUILTIN_LABELS)
    if (aCommon !== bCommon) return bCommon - aCommon
    return a.label.localeCompare(b.label, 'zh-CN')
  })
  return found
}

export function getCurrentIdeTheme(): string {
  try {
    const val = vscode.workspace.getConfiguration?.('workbench')?.get<string>('colorTheme')
    return typeof val === 'string' && val.length <= 160 && !/[\u0000-\u001f]/.test(val) ? val : ''
  } catch {
    return ''
  }
}

export async function setIdeTheme(themeId: string): Promise<boolean> {
  if (!themeId || themeId.length > 160 || /[\r\n\t]/.test(themeId)) return false
  try {
    const target = vscode.ConfigurationTarget?.Global ?? 1
    await vscode.workspace.getConfiguration?.('workbench')?.update('colorTheme', themeId, target)
    return true
  } catch {
    return false
  }
}

// Tracks host chrome folding cleanly so:
// 1. Setup opens on an uncluttered stage without sidebars competing for attention.
// 2. Saving "focus" layout immediately folds sidebars (even before opening Chapter 1).
// 3. If the author later clicks "显示书稿侧栏", opening the next chapter won't slam it shut again.
export function createLayoutDirector(initiallyFolded = false) {
  let activeLayout: AuthorLayout = initiallyFolded ? 'focus' : 'desk'
  let activeFold = initiallyFolded
  let authorRestored = false

  const exec = async (cmd: string) => {
    try { await vscode.commands.executeCommand(cmd) } catch { /* host variant may omit command */ }
  }

  return {
    async applyLayout(layout: AuthorLayout, foldPanels: boolean) {
      activeLayout = layout
      activeFold = layout === 'focus' && foldPanels
      authorRestored = true
      if (activeFold) {
        await exec('workbench.action.closeSidebar')
        await exec('workbench.action.closeAuxiliaryBar')
        await exec('workbench.action.closePanel')
      } else {
        await exec(layout === 'ide' ? 'workbench.view.explorer' : 'workbench.view.extension.novelcraft')
      }
    },
    async onChapterReady() {
      if (activeLayout === 'focus' && activeFold && !authorRestored) {
        authorRestored = true
        await exec('workbench.action.closeSidebar')
        await exec('workbench.action.closeAuxiliaryBar')
        await exec('workbench.action.closePanel')
      }
    },
    async restoreViews() {
      authorRestored = true
      await exec('workbench.view.extension.novelcraft')
    },
  }
}
