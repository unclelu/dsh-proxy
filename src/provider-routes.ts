/**
 * The per-provider route table: provider id → the dispatcher its model
 * requests use, plus one composite-key route per per-model exception
 * (`modelRouteKey(provider, modelId)`). Dispatchers are shared per proxy URL, and a replaced table is
 * closed gracefully (`close()`, not `destroy()`) so a stream already running
 * on it finishes. A dispatcher is only built when a request first asks for it,
 * so a table of routes nobody has used yet costs nothing at startup.
 */
import type { Dispatcher } from 'undici'
import { undici } from './undici.ts'
import type { ProviderProxyConfig } from './config.ts'
import { parseProxyUrl, redactProxyUrl } from './proxy-url.ts'

export interface ProviderRoute {
  readonly dispatcher: Dispatcher
  /** Credential-free description for logs and status. */
  readonly label: string
}

export interface RouteTable {
  readonly routes: ReadonlyMap<string, ProviderRoute>
  close(): Promise<void>
}

export interface RouteIssue {
  provider: string
  model?: string
  message: string
}

/** Route-table key for one model exception; NUL keeps slash-bearing model ids unambiguous. */
export function modelRouteKey(provider: string, model: string): string {
  return provider + '\u0000' + model
}

/**
 * Build the dispatchers for every enabled provider entry and every enabled
 * per-model exception (provider-level `enabled: false` does not disable them).
 * @param providers - the `providers` section.
 * @returns the table, plus one issue per entry that could not be used (it stays on the global route).
 */
export function createRouteTable(providers: Readonly<Record<string, ProviderProxyConfig>>): { table: RouteTable; issues: RouteIssue[] } {
  const routes = new Map<string, ProviderRoute>()
  const owned = new Map<string, { create: () => Dispatcher; made?: Dispatcher }>()
  const route = (key: string, create: () => Dispatcher, label: string): ProviderRoute => {
    let cell = owned.get(key)
    if (cell === undefined) owned.set(key, cell = { create })
    const shared = cell
    return { get dispatcher() { return shared.made ??= shared.create() }, label }
  }
  const issues: RouteIssue[] = []
  const addRoute = (routeKey: string, cfg: { mode: string; url: string }, issue: { provider: string; model?: string }): void => {
    if (cfg.mode === 'direct') {
      routes.set(routeKey, route('direct', () => new (undici().Agent)(), '直连'))
      return
    }
    let url: URL
    try {
      url = parseProxyUrl(cfg.url)
    } catch (error) {
      issues.push({ ...issue, message: (error as Error).message })
      return
    }
    const key = url.href
    routes.set(routeKey, route(key, () => new (undici().ProxyAgent)({ uri: key.replace(/\/$/, '') }), redactProxyUrl(url)))
  }
  for (const [provider, entry] of Object.entries(providers)) {
    if (entry.enabled) addRoute(provider, entry, { provider })
    for (const [modelId, model] of Object.entries(entry.models ?? {})) {
      if (model.enabled === false) continue
      addRoute(modelRouteKey(provider, modelId), model, { provider, model: modelId })
    }
  }
  return {
    table: {
      routes,
      async close() {
        await Promise.allSettled([...owned.values()].map(cell => cell.made?.close()))
      },
    },
    issues,
  }
}
