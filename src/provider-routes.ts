/**
 * The per-provider route table: provider id → the dispatcher its model
 * requests use, plus one composite-key route per per-model exception
 * (`modelRouteKey(provider, modelId)`). Dispatchers are owned by the
 * shared DispatcherPool (one per proxy URL, design G4/D5), so a table
 * only holds pool keys: replacing a table drops its references and the
 * pool closes its dispatchers at plugin unload. A dispatcher is only
 * built when a request first asks for it, so a table of routes nobody
 * has used yet costs nothing at startup.
 */
import type { DispatcherPool, RouteDispatcher } from './dispatcher-pool.ts'
import type { ProviderProxyConfig } from './types.ts'
import { parseProxyUrl, redactProxyUrl } from './proxy-url.ts'

export interface ProviderRoute {
  /** The pooled dispatcher for this route; undefined when creation failed or the host factory is missing (caller falls back to the global route). */
  getDispatcher(): Promise<RouteDispatcher | undefined>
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
 * Build the routes for every enabled provider entry and every enabled
 * per-model exception (provider-level `enabled: false` does not disable them).
 * @param providers - the `providers` section.
 * @param pool - the shared dispatcher pool dispatchers are drawn from.
 * @returns the table, plus one issue per entry that could not be used (it stays on the global route).
 */
export function createRouteTable(providers: Readonly<Record<string, ProviderProxyConfig>>, pool: DispatcherPool): { table: RouteTable; issues: RouteIssue[] } {
  const routes = new Map<string, ProviderRoute>()
  const route = (poolKey: string, label: string): ProviderRoute => ({
    label,
    getDispatcher: () => pool.get(poolKey),
  })
  const issues: RouteIssue[] = []
  const addRoute = (routeKey: string, cfg: { mode: string; url?: string }, issue: { provider: string; model?: string }): void => {
    if (cfg.mode === 'direct') {
      routes.set(routeKey, route('', '直连'))
      return
    }
    let url: URL
    try {
      url = parseProxyUrl(cfg.url ?? '')
    } catch (error) {
      issues.push({ ...issue, message: (error as Error).message })
      return
    }
    routes.set(routeKey, route(url.href, redactProxyUrl(url)))
  }
  for (const [provider, entry] of Object.entries(providers)) {
    if (entry.enabled) addRoute(provider, entry, { provider })
    for (const [modelId, model] of Object.entries(entry.models ?? {})) {
      if (model.enabled === false) continue
      addRoute(modelRouteKey(provider, modelId), model, { provider, model: modelId })
    }
  }
  let closed = false
  return {
    table: {
      routes,
      async close() {
        // Dispatchers belong to the pool; closing a table only drops
        // its references. In-flight streams keep their pooled
        // dispatcher until the pool closes at unload.
        if (closed) return
        closed = true
        routes.clear()
      },
    },
    issues,
  }
}
