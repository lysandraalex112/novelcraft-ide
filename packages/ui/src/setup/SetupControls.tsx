import type { ReactNode } from 'react'
import { creatorPersona } from '../../../shared/authorPresets'
import type { AuthorDefaults, AuthorPaths, Paper, SetupRequest, SetupState } from '../../../shared/authorProfile'
import { Check, X } from '../symbols'
import { Folder } from './SetupSchematics'

export type SetupTools = {
  value: AuthorDefaults
  state: SetupState
  change(next: Partial<AuthorDefaults>): void
  print(next: Partial<Paper>): void
  send(request: SetupRequest): void
}

export function Segments<K extends string>({ label, choices, value, select, compact }: {
  label: string; choices: readonly (readonly [K, string])[]; value: K; select(key: K): void; compact?: boolean
}) {
  return <div className="v5-segments" role="group" aria-label={label}>
    {choices.map(([key, title]) => <button type="button" key={key} aria-pressed={value === key}
      onClick={() => select(key)}>{value === key && !compact && <Check/>}{title}</button>)}
  </div>
}

export function Chips<K extends string>({ label, choices, value, select }: {
  label: string; choices: readonly (readonly [K, string])[]; value: K[]; select(keys: K[]): void
}) {
  return <div className="v5-chips" role="group" aria-label={label}>
    {choices.map(([key, title]) => {
      const chosen = value.includes(key)
      return <button key={key} type="button" aria-pressed={chosen}
        onClick={() => select(chosen ? value.filter(k => key !== k) : [...value, key])}>
        {chosen && <Check/>}{title}
      </button>
    })}
  </div>
}

export function Toggle({ label, checked, set }: { label: string; checked: boolean; set(value: boolean): void }) {
  return <button type="button" role="switch" className="v5-toggle" aria-checked={checked} onClick={() => set(!checked)}>
    <span>{label}</span><i aria-hidden="true"/>
  </button>
}

export function Group({ label, children }: { label: string; children: ReactNode }) {
  return <div className="v5-group"><strong>{label}</strong>{children}</div>
}

export function PathField({ field, label, hint, tools }: { field: keyof AuthorPaths; label: string; hint?: string; tools: SetupTools }) {
  const { state, send } = tools
  const value = state.profile.paths[field]
  const program = field === 'simulator'
  return <div className="v5-path" data-field={field} role="group" aria-label={label}>
    <Folder file={program}/>
    <output title={value || undefined} className={value ? '' : 'v5-muted'}>{value || hint || '尚未选择'}</output>
    {value && <button type="button" className="v5-x" aria-label={'清除' + label}
      onClick={() => send({ type: 'setupLocation', key: field, clear: true })}><X/></button>}
    <button type="button" className="v5-tonal" data-browse={field}
      onClick={() => send({ type: 'browsePath', target: field })}><Folder file={program}/>{program ? '浏览程序…' : '浏览文件夹…'}</button>
  </div>
}

export function TavernButton({ tools }: { tools: SetupTools }) {
  const { value, state, send } = tools
  const selection = state.tavernSelection
  return <div className="v5-tavern">
    <button type="button" className="v5-tonal" data-browse="tavern" title={selection?.name}
      onClick={() => send({ type: 'browsePath', target: 'tavern', scholar: value.persona === 'scholar' || value.creativeMode === 'hybrid' })}>
      <Folder/>{selection ? '已选 ' + selection.count + ' 张 · 重新选择…' : '导入酒馆角色卡…'}
    </button>
    {selection && <button type="button" className="v5-x" aria-label="移除所选酒馆卡" onClick={() => send({ type: 'clearTavern' })}><X/></button>}
  </div>
}

export function Storage({ tools, title }: { tools: SetupTools; title: string }) {
  const { value, state, send, change } = tools
  const shelf = state.profile.paths.shelf
  const sep = state.platform === 'win32' ? '\\' : '/'
  const target = shelf && title.trim() ? shelf.replace(/[\\/]+$/, '') + sep + title.trim() : ''
  return <section className="v5-block v5-storage" aria-label="书柜位置" data-location={state.platform} tabIndex={-1}>
    <div className="v5-spread">
      <div className="v5-row">
        <strong>书柜位置</strong>
        <div className="v5-chips" role="group" aria-label="本机可选位置">
          {state.storagePresets?.map(p => <button key={p.id} title={p.path} data-preset={p.id}
            aria-pressed={shelf === p.path} onClick={() => send({ type: 'chooseStorage', id: p.id })}>
            {shelf === p.path && <Check/>}{p.label}
          </button>)}
        </div>
        {state.mock && <Segments compact value={state.platform ?? 'win32'} label="模拟系统"
          choices={[['win32','Windows'],['darwin','macOS'],['linux','Linux']]}
          select={platform => send({ type: 'mockPlatform', platform })}/>}
      </div>
      <Toggle label={creatorPersona[value.persona].history} checked={value.autoGitCommitOnSnapshot}
        set={autoGitCommitOnSnapshot => change({ autoGitCommitOnSnapshot })}/>
    </div>
    <PathField field="shelf" label="书柜位置" hint="点选上方位置，或自己挑一个文件夹" tools={tools}/>
    <small aria-live="polite">{target ? '新书位置　' + target : shelf ? '每本书会有自己的文件夹。' : '由你选择，确认前不会建立书稿。'}
      {!value.autoGitCommitOnSnapshot && '　仅保留本机快照。'}</small>
  </section>
}
