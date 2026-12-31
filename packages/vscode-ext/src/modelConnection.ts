import type { ExtensionContext } from 'vscode'
import { manualModel, deepSeekFlash } from '../../core/src/manualModel'
import { isRecord } from '../../core/src/types'

const sourceKey = 'novelcraft.manualModel.source.v1'
const legacyAddress = 'novelcraft.manualModel.config.v1'
const legacyKey = 'novelcraft.manualModel.apiKey.v1'
const connection = 'novelcraft.manualModel.connection.v2'
type Config = NonNullable<ReturnType<typeof manualModel>>
type Choice = 'disabled' | 'flash' | 'environment' | Config
type Source = Exclude<Choice, Config> | 'stored' | 'saved'

function validate(value: unknown): Config | undefined {
  if (!isRecord(value) || typeof value.url !== 'string' || typeof value.model !== 'string' ||
      typeof value.key !== 'string') return
  return manualModel({ NOVELCRAFT_CHAT_URL: value.url, NOVELCRAFT_MODEL: value.model, NOVELCRAFT_API_KEY: value.key })
}

// Only the route lives in Memento. In particular, two rapid Memento updates on
// the desktop can keep "saved" and lose the endpoint. Never pair the password
// from one generation with the address from another.
export function modelConnection(
  { globalState, secrets }: Pick<ExtensionContext, 'globalState' | 'secrets'>,
  revoke: () => void,
  publish: (available: boolean) => void,
) {
  let source = globalState.get<Source>(sourceKey)
  let epoch = 0
  let mutation = 0
  let writing = false
  let tail = Promise.resolve()
  const stored = async () => {
    const value = await secrets.get(connection)
    return value ? validate(JSON.parse(value) as unknown) : undefined
  }
  const legacy = async () => {
    const address = globalState.get<unknown>(legacyAddress)
    if (!isRecord(address)) return
    return validate({ url: address.url, model: address.model, key: await secrets.get(legacyKey) })
  }
  const resolve = async (): Promise<Config | undefined> => {
    try {
      switch (source) {
        case 'flash': return deepSeekFlash(process.env)
        case 'environment': return manualModel(process.env)
        case 'stored': return await stored()
        case 'saved': return await legacy()
        // Do not open the keychain when starting in an unrelated window.
        case undefined: return globalState.get(legacyAddress) === undefined ? manualModel(process.env) : await legacy()
        default: return
      }
    } catch { return }
  }
  const refresh = async () => {
    const pending = ++epoch
    const cfg = await resolve()
    if (pending === epoch) publish(Boolean(cfg))
  }
  const invalidate = () => {
    ++epoch
    revoke()
  }
  const forgetLegacy = async () => {
    await secrets.delete(legacyKey)
    if (globalState.get(legacyAddress) !== undefined) await globalState.update(legacyAddress, undefined)
  }
  function set(choice: Choice): Promise<boolean> {
    const turn = ++mutation
    source = 'disabled'
    writing = true
    invalidate()
    const result = tail.then(async () => {
      if (turn !== mutation) return false
      try {
        const next = typeof choice === 'string' ? choice : 'stored'
        if (typeof choice !== 'string') {
          const config = validate(choice)
          if (!config) throw Error()
          await secrets.store(connection, JSON.stringify(config))
          const check = await stored()
          if (!check || check.url !== config.url || check.model !== config.model || check.key !== config.key) throw Error()
          await forgetLegacy()
        }
        if (next === 'disabled') {
          // Attempt both generations even if one secret service call fails.
          const removed = await Promise.allSettled([secrets.delete(connection), forgetLegacy()])
          if (removed.some(r => r.status === 'rejected') ||
              await secrets.get(connection) !== undefined || await secrets.get(legacyKey) !== undefined) throw Error()
        }
        if (turn !== mutation) return false
        await globalState.update(sourceKey, next)
        if (turn !== mutation) return false
        if (globalState.get(sourceKey) !== next) throw Error()
        source = next
        const current = await resolve()
        if (turn !== mutation) return false
        if (next !== 'disabled' && !current) throw Error()
        if (typeof choice !== 'string' && (current?.url !== choice.url || current.model !== choice.model ||
            current.key !== choice.key)) throw Error()
        publish(Boolean(current))
        return true
      } catch {
        if (turn === mutation) {
          source = 'disabled'
          try { await globalState.update(sourceKey, source) } catch { /* disabled for this window */ }
          publish(false)
        }
        return false
      } finally {
        if (turn === mutation) writing = false
      }
    })
    tail = result.then(() => {})
    return result
  }
  return {
    resolve, refresh, set,
    get configured() { return Boolean(source || globalState.get(legacyAddress)) },
    get saved() { return source === 'stored' || source === 'saved' || (!source && Boolean(globalState.get(legacyAddress))) },
    async address() {
      try {
        const prev = source === 'stored' ? await stored() : await legacy()
        if (prev) return { url: prev.url, model: prev.model }
      } catch { /* Never prefill an invalid connection. */ }
    },
    changed(key: string) {
      if (writing || (key !== connection && key !== legacyKey)) return
      invalidate()
      void refresh()
    },
  }
}
