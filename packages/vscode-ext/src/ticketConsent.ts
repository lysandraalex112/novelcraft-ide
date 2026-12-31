import type { TicketPolicy } from '../../shared/authorProfile'

type Route = 'subscription' | 'custom'
type Target = {
  route: Route
  book: string
  branch: string
  url?: string
  model?: string
}

// This object lives for one extension window. Never serialize it, or use a
// preference, a previous receipt or a webview message as a grant.
export class TicketConsent {
  private readonly grants = new Map<Route, string>()
  private readonly epochs = { subscription: 0, custom: 0 }

  get active() { return this.grants.size > 0 }

  invalidate(route?: Route) {
    if (!route) {
      this.invalidate('subscription')
      this.invalidate('custom')
      return
    }
    this.epochs[route]++
    this.grants.delete(route)
  }

  request(target: Target, policy: TicketPolicy) {
    const { route, book, branch, url, model } = target
    const key = JSON.stringify([book, branch, url, model])
    const session = policy === 'sessionQuiet'
    if (this.grants.has(route) && this.grants.get(route) !== key) this.invalidate(route)
    const epoch = this.epochs[route]
    const valid = () => policy !== 'localOnly' && epoch === this.epochs[route]
    return {
      valid,
      approved: session && this.grants.get(route) === key,
      // Called only after the host validated the document and accepted a job.
      remember: () => { if (session && valid()) this.grants.set(route, key) },
    }
  }
}
