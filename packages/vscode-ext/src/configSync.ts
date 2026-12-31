import path from 'node:path'
import * as vscode from 'vscode'
import { isAuthorProfile, newAuthorDefaults, type AuthorProfile } from '../../shared/authorProfile'

// Read only explicit user settings. A book's .vscode/settings.json must not
// change the author's connection policy, book destination or global defaults.
function values({ defaults: d, paths }: AuthorProfile) {
  return {
    layout: d.layout, paperTheme: d.paper.theme, font: d.paper.font, fontSize: d.paper.size,
    lineHeight: d.paper.line, measure: d.paper.measure, quoteStyle: d.paper.quoteStyle,
    defaultBookshelfPath: paths.shelf, silentCheckTrigger: d.silentTrigger,
    silentChecks: d.silentChecks, backgroundTicketPolicy: d.ticketPolicy, chapterTokenBudget: d.tokenBudget,
  }
}

type Field = keyof ReturnType<typeof values>

export function profileFromSettings(profile: AuthorProfile, read: (key: Field) => unknown): AuthorProfile {
  let result = profile
  for (const key of Object.keys(values(profile)) as Field[]) {
    const value = read(key)
    if (value === undefined || JSON.stringify(values(result)[key]) === JSON.stringify(value)) continue
    const next = structuredClone(result)
    const d = next.defaults
    // Assign to a copy, then validate the full shape before accepting each change.
    const assign = (target: object, name: string) => Object.assign(target, { [name]: value })
    switch (key) {
      case 'layout': assign(d, 'layout'); break
      case 'paperTheme': assign(d.paper, 'theme'); break
      case 'font': case 'measure': case 'quoteStyle': assign(d.paper, key); break
      case 'fontSize': assign(d.paper, 'size'); break
      case 'lineHeight': assign(d.paper, 'line'); break
      case 'silentCheckTrigger': assign(d, 'silentTrigger'); break
      case 'silentChecks': assign(d, key); break
      case 'backgroundTicketPolicy': assign(d, 'ticketPolicy'); break
      case 'chapterTokenBudget': assign(d, 'tokenBudget'); break
      case 'defaultBookshelfPath':
        if (typeof value !== 'string' || (value && (!path.isAbsolute(value) || /^[\\/]{2}/.test(value)))) continue
        next.paths.shelf = value
        break
    }
    if (!isAuthorProfile(next)) continue
    if (key === 'paperTheme') { d.syncPaperWithIde = d.paper.theme === 'host'; d.palette = d.paper.theme }
    if (key === 'layout') {
      const preset = newAuthorDefaults(d.layout)
      d.foldPanels = preset.foldPanels
      const { markMode, notes, trayDock, numbers, measure } = preset.paper
      Object.assign(d.paper, { markMode, notes, trayDock, numbers, measure })
    }
    result = next
  }
  return result
}

export function readIdeSettings(profile: AuthorProfile, change?: vscode.ConfigurationChangeEvent) {
  const cfg = vscode.workspace.getConfiguration?.('novelcraft')
  if (!cfg?.inspect) return profile
  return profileFromSettings(profile, key => {
    if (change && !change.affectsConfiguration('novelcraft.' + key)) return
    const setting = cfg.inspect<unknown>(key)
    return setting?.globalValue ?? (change ? setting?.defaultValue : undefined)
  })
}

export async function syncProfileToIdeConfig(profile: AuthorProfile): Promise<boolean> {
  const cfg = vscode.workspace.getConfiguration?.('novelcraft')
  if (!cfg?.update) return false
  let ok = true
  const target = vscode.ConfigurationTarget?.Global ?? 1
  for (const [key, value] of Object.entries(values(profile))) {
    try {
      const current = cfg.inspect?.(key)?.globalValue
      if (JSON.stringify(current) !== JSON.stringify(value)) await cfg.update(key, value, target)
    } catch { ok = false }
  }
  return ok
}
