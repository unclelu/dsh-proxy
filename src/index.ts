/**
 * @copylee/dsh-proxy — proxy settings for DeepSeek Harness.
 *
 * - `global`: one HTTP(S) proxy for every outbound request of the Harness
 *   (model calls, web search / fetch, HTTP MCP, spawned tools).
 * - `providers.<id>`: a proxy (or forced direct connection) for one LLM
 *   provider's model requests, overriding the global route for that provider.
 *
 * Both sections are volatile config, edited from the Settings page this
 * package ships (or `cordis.patch.yml`); changes apply to the next request.
 *
 * ```yaml
 * - id: dsh-proxy
 *   name: '@copylee/dsh-proxy'
 *   config:
 *     global:
 *       enabled: true
 *       url: http://127.0.0.1:7890
 *     providers:
 *       anthropic: { mode: proxy, url: http://127.0.0.1:7890 }
 *       deepseek: { mode: direct }
 * ```
 *
 * @module @copylee/dsh-proxy
 */
import type { Context } from '@deepseek-ai/cordis'
import type { LiveConfig } from './config.ts'
import type { ModelProxyConfig, ProviderProxyConfig, ProxySettings } from './types.ts'
import { acquireFetchRouter } from './fetch-router.ts'
import { detectSystemProxy } from './system-proxy.ts'
import { providerModelsRoute, statusRoute, type ModelCatalogService } from './status-route.ts'
import { GlobalProxyLayer } from './global.ts'
import { createRouteTable, modelRouteKey, type RouteTable } from './provider-routes.ts'
import { DisposableStack } from './disposable-stack.ts'

export { Config } from './config.ts'
export type { GlobalConfig, GlobalProxyConfig, ModelException, ModelProxyConfig, ProviderConfig, ProviderProxyConfig, ProxySettings } from './types.ts'
export { parseProxyUrl, redactProxyUrl, ProxyUrlError } from './proxy-url.ts'

export const name = '@copylee/dsh-proxy'

/**
 * How long a replaced provider route stays open. A stream that started on it
 * may still issue requests (a retry, a follow-up call) under its old scope.
 */
export const RETIRED_ROUTE_GRACE_MS = 10 * 60_000

/** The parts of the Harness `llm` service this plugin touches. */
interface LlmService {
  discoverModels?: (settingsNs: string, request: { provider?: string }, signal?: AbortSignal) => Promise<unknown>
}

/** The Context surface used here, typed locally so the plugin needs no dsh type packages. */
interface ProxyContext {
  effect(execute: () => (() => unknown) | void, label?: string): unknown
  on(name: string, listener: (...args: any[]) => any, options?: { global?: boolean }): () => void
  inject(deps: string[], callback: (ctx: ProxyContext) => void): unknown
  get(name: string): unknown
  logger(name: string): { info(message: string): void; warn(message: string): void }
  webServer: { register(route: ReturnType<typeof statusRoute> | ReturnType<typeof providerModelsRoute>): () => void }
  llm: LlmService
}

/** Read both live references once, for one reconciliation. */
function snapshot(config: LiveConfig): ProxySettings {
  return {
    global: config.global.get() ?? { enabled: false, url: '', noProxy: [] },
    providers: config.providers.get() ?? {},
  }
}

/** Whether any enabled provider- or model-level entry needs system proxy detection. */
function needsSystemProxy(providers: Readonly<Record<string, ProviderProxyConfig>>): boolean {
  return Object.values(providers).some(entry =>
    (entry.enabled && entry.mode === 'system')
    || Object.values(entry.models ?? {}).some(m => m.enabled !== false && m.mode === 'system'))
}

/** Resolve `system` entries (provider and model level) to the detected proxy, without mutating the snapshot. */
function resolveSystemProxyUrls(providers: Readonly<Record<string, ProviderProxyConfig>>, url: string): Record<string, ProviderProxyConfig> {
  let changed = false
  const resolved = Object.fromEntries(Object.entries(providers).map(([id, entry]) => {
    let next = entry
    if (entry.models !== undefined) {
      let modelsChanged = false
      const models = Object.fromEntries(Object.entries(entry.models).map(([modelId, model]) => {
        if (model.mode !== 'system') return [modelId, model]
        modelsChanged = true
        return [modelId, { ...model, mode: 'proxy' as const, url }]
      }))
      if (modelsChanged) next = { ...next, models }
    }
    if (entry.mode === 'system') next = { ...next, mode: 'proxy' as const, url }
    if (next !== entry) changed = true
    return [id, next]
  }))
  return changed ? resolved : providers
}

/**
 * Point every `proxy` entry (provider and model level) at the global proxy
 * URL: per-entry proxy URLs are ignored, so choosing "use proxy" anywhere
 * reuses the one global proxy setting. Runs before system resolution, so
 * `system` entries are untouched here and get the detected proxy afterwards.
 * Returns the original object when nothing changed.
 */
function resolveGlobalProxyUrls(providers: Readonly<Record<string, ProviderProxyConfig>>, globalUrl: string): Record<string, ProviderProxyConfig> {
  let changed = false
  const resolved = Object.fromEntries(Object.entries(providers).map(([id, entry]) => {
    let next = entry
    if (entry.models !== undefined) {
      let modelsChanged = false
      const models = Object.fromEntries(Object.entries(entry.models).map(([modelId, model]) => {
        if (model.mode !== 'proxy' || model.url === globalUrl) return [modelId, model]
        modelsChanged = true
        return [modelId, { ...model, url: globalUrl }]
      }))
      if (modelsChanged) next = { ...next, models }
    }
    if (entry.mode === 'proxy' && entry.url !== globalUrl) next = { ...next, url: globalUrl }
    if (next !== entry) changed = true
    return [id, next]
  }))
  return changed ? resolved : providers
}

export function apply(context: Context, config: LiveConfig): void {
  const ctx = context as unknown as ProxyContext
  const logger = ctx.logger('dsh-proxy')
  // Keep the launch environment separate from proxy variables installed by this plugin.
  const launchEnv = { ...process.env }
  const detect = () => detectSystemProxy({ env: launchEnv })
  const global = new GlobalProxyLayer({
    detectSystemProxy: detect,
    info: message => { logger.info(message) },
    warn: message => { logger.warn(message) },
  })

  // Provider routes: rebuilt on every change, read on every request.
  let table: RouteTable = createRouteTable({}).table
  const retired = new Map<ReturnType<typeof setTimeout>, RouteTable>()
  const stack = new DisposableStack()
  let lastProviders: Readonly<Record<string, ProviderProxyConfig>> | undefined

  const updateProviders = (providers: Readonly<Record<string, ProviderProxyConfig>>): void => {
    if (providers === lastProviders) return
    lastProviders = providers
    const { table: next, issues } = createRouteTable(providers)
    for (const issue of issues) logger.warn(issue.model === undefined
      ? `提供商 ${issue.provider} 的代理未生效：${issue.message}`
      : `提供商 ${issue.provider} 模型 ${issue.model} 的代理未生效：${issue.message}`)
    for (const [key, route] of next.routes) {
      const sep = key.indexOf('\u0000')
      logger.info(`提供商 ${sep < 0 ? key : `${key.slice(0, sep)}/${key.slice(sep + 1)}`} → ${route.label}`)
    }
    const previous = table
    table = next
    const timer = setTimeout(() => {
      retired.delete(timer)
      void previous.close()
    }, RETIRED_ROUTE_GRACE_MS)
    timer.unref?.()
    retired.set(timer, previous)
  }

  let generation = 0
  let stopped = false
  let resolvedKey = ''
  const reconcile = (): void => {
    const settings = snapshot(config)
    const current = ++generation
    if (needsSystemProxy(settings.providers) || settings.global.mode === 'system') {
      void detect().then(system => {
        if (stopped || current !== generation) return
        const resolved = resolveSystemProxyUrls(
          resolveGlobalProxyUrls(settings.providers, settings.global.mode === 'system' ? (system?.url ?? '') : settings.global.url),
          system?.url ?? '',
        )
        const key = JSON.stringify(resolved)
        if (key !== resolvedKey) { resolvedKey = key; updateProviders(resolved) }
      }).catch(error => logger.warn(`系统代理检测失败：${String(error)}`))
    } else {
      resolvedKey = ''
      updateProviders(resolveGlobalProxyUrls(settings.providers, settings.global.url))
    }
    global.apply(settings.global).catch((error: unknown) => {
      logger.warn(`全局代理安装失败：${error instanceof Error ? error.message : String(error)}`)
    })
  }

  ctx.effect(() => {
    reconcile()
    const stop = ctx.on('loader/volatile-update', () => { reconcile() })
    const poll = setInterval(() => { const providers = snapshot(config).providers; if (snapshot(config).global.mode === 'system' || needsSystemProxy(providers)) reconcile() }, 30_000)
    poll.unref?.()
    stack.register(() => stop())
    stack.register(() => clearInterval(poll))
    // BUG-03: force-close retired tables on unload instead of only clearing their timers.
    stack.register(async () => {
      const pending = [...retired.values()]
      for (const timer of retired.keys()) clearTimeout(timer)
      retired.clear()
      await Promise.allSettled(pending.map(routeTable => routeTable.close()))
    })
    stack.register(() => global.close())
    stack.register(() => table.close())
    return async () => {
      stopped = true
      await stack.dispose()
    }
  }, 'dsh-proxy: routes')

  ctx.inject(['webServer'], serverCtx => {
    serverCtx.effect(() => {
      const offStatus = serverCtx.webServer.register(statusRoute(detect))
      const offModels = serverCtx.webServer.register(providerModelsRoute(() => ctx.get('llm') as ModelCatalogService | undefined))
      return () => { offModels(); offStatus() }
    }, 'dsh-proxy: web bridges')
  })

  // The provider layer needs the llm service; without it only the global layer runs.
  ctx.inject(['llm'], (llmCtx) => {
    llmCtx.effect(() => {
      const router = acquireFetchRouter()
      const stopStream = llmCtx.on('llm/stream', (options: { provider?: string; model?: string }, next: () => AsyncIterable<unknown>) => {
        const route = options.provider === undefined
          ? undefined
          : (options.model === undefined ? undefined : table.routes.get(modelRouteKey(options.provider, options.model)))
            ?? table.routes.get(options.provider)
        return route === undefined ? next() : router.wrap(route.dispatcher, next)
      }, { global: true })

      // "Fetch available models" on the Models page should use the same route.
      // Provider-level only: discovery requests carry no model id, so per-model exceptions cannot apply.
      const llm = llmCtx.llm
      const original = llm.discoverModels
      let patched: LlmService['discoverModels'] | undefined
      if (typeof original === 'function') {
        patched = function discoverModels(this: unknown, settingsNs, request, signal) {
          const route = request?.provider === undefined ? undefined : table.routes.get(request.provider)
          const call = () => original.call(this, settingsNs, request, signal)
          return route === undefined ? call() : router.run(route.dispatcher, call)
        }
        try {
          llm.discoverModels = patched
        } catch {
          patched = undefined
        }
      }

      return () => {
        stopStream()
        if (patched !== undefined && llm.discoverModels === patched) llm.discoverModels = original
        router.release()
      }
    }, 'dsh-proxy: provider routing')
  })
}
