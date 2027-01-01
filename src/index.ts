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
import { GlobalController } from './global-controller.ts'
import {
  computeDesiredGlobalState,
  needsSystemDetection,
  normalizeLegacyProvider,
  resolveEntryRoute,
  type GlobalState,
  type NormalizedProvider,
  type SystemInfoLike,
} from './semantics.ts'
import { createRouteTable, modelRouteKey, type RouteTable } from './provider-routes.ts'
import { DispatcherPool } from './dispatcher-pool.ts'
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

/** Normalize every legacy provider entry once per snapshot (design G3). */
function normalizeProviders(providers: Readonly<Record<string, ProviderProxyConfig>>): Record<string, NormalizedProvider> {
  return Object.fromEntries(Object.entries(providers).map(([id, entry]) => [id, normalizeLegacyProvider(entry)]))
}

/**
 * Fold every normalized entry through the truth table into the
 * effective legacy shape the route table builder consumes: each entry
 * becomes an explicit proxy route (with its resolved URL) or an
 * explicit direct route. Model exceptions resolve by their own mode.
 */
interface EffectiveProviders {
  providers: Record<string, ProviderProxyConfig>
  /** Truth-table participation hints, logged once per rebuild. */
  hints: Array<{ provider: string; model?: string; message: string }>
}

function effectiveProviders(
  providers: Readonly<Record<string, NormalizedProvider>>,
  state: GlobalState,
  systemInfo: SystemInfoLike | null,
): EffectiveProviders {
  const hints: EffectiveProviders["hints"] = []
  const effectiveEntry = (provider: string, entry: NormalizedProvider | { mode: NormalizedProvider["mode"]; url?: string }, model?: string): ProviderProxyConfig => {
    const route = resolveEntryRoute(entry.mode, state, systemInfo)
    if (route.hint !== undefined) hints.push(model === undefined ? { provider, message: route.hint } : { provider, model, message: route.hint })
    return route.kind === "proxy"
      ? { enabled: true, mode: "proxy", url: route.url ?? "" }
      : { enabled: true, mode: "direct", url: "" }
  }
  const folded = Object.fromEntries(Object.entries(providers).map(([id, entry]) => {
    const models = entry.models === undefined ? undefined : Object.fromEntries(
      Object.entries(entry.models).map(([modelId, model]) => [modelId, effectiveEntry(id, model, modelId)]))
    return [id, { ...effectiveEntry(id, entry), ...(models === undefined ? {} : { models }) }]
  }))
  return { providers: folded, hints }
}
export function apply(context: Context, config: LiveConfig): void {
  const ctx = context as unknown as ProxyContext
  const logger = ctx.logger('dsh-proxy')
  // Keep the launch environment separate from proxy variables installed by this plugin.
  const launchEnv = { ...process.env }
  const detect = () => detectSystemProxy({ env: launchEnv })
  const pool = new DispatcherPool({ warn: message => { logger.warn(message) } })
  const controller = new GlobalController({
    info: message => { logger.info(message) },
    warn: message => { logger.warn(message) },
  })

  // Provider routes: rebuilt on every change, read on every request.
  let table: RouteTable = createRouteTable({}, pool).table
  const retired = new Map<ReturnType<typeof setTimeout>, RouteTable>()
  const stack = new DisposableStack()
  let lastProviders: Readonly<Record<string, ProviderProxyConfig>> | undefined

  const updateProviders = (providers: Readonly<Record<string, ProviderProxyConfig>>): void => {
    if (providers === lastProviders) return
    lastProviders = providers
    const { table: next, issues } = createRouteTable(providers, pool)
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
  /**
   * One snapshot per reconciliation: normalize once, detect once (TTL
   * cached), derive the desired global state and the effective routes,
   * then let the controller dedup by desired key and the content key
   * below dedup the route rebuild. Volatile config events force the
   * rebuild path; the controller still dedups its own transition.
   */
  const reconcile = (force = false): void => {
    const settings = snapshot(config)
    const current = ++generation
    const normalized = normalizeProviders(settings.providers)
    const finish = (hostAvailable: boolean, systemInfo: SystemInfoLike | null): void => {
      if (stopped || current !== generation) return
      const desired = computeDesiredGlobalState(settings.global, systemInfo, hostAvailable)
      const { providers: effective, hints } = effectiveProviders(normalized, desired.state, systemInfo)
      const key = desired.key + '\n' + JSON.stringify(effective)
      void controller.transition(desired).catch((error: unknown) => {
        logger.warn(`全局代理安装失败：${error instanceof Error ? error.message : String(error)}`)
      })
      if (!force && key === resolvedKey) return
      resolvedKey = key
      for (const hint of hints) logger.warn(hint.model === undefined
        ? `提供商 ${hint.provider} 的代理未生效：${hint.message}`
        : `提供商 ${hint.provider} 模型 ${hint.model} 的代理未生效：${hint.message}`)
      updateProviders(effective)
    }
    const cached = controller.cachedHostAvailable()
    if (cached === undefined) {
      // Probe still in flight: assume the host package is present so
      // routes build synchronously, then re-reconcile once it settles
      // (a host-missing verdict changes the key and rebuilds direct).
      void controller.hostAvailable().then(() => { if (!stopped) reconcile(force) })
    }
    const hostAvailable = cached ?? true
    if (hostAvailable && needsSystemDetection(normalized, settings.global)) {
      void detect().then(
        systemInfo => finish(hostAvailable, systemInfo),
        (error: unknown) => { logger.warn(`系统代理检测失败：${String(error)}`); finish(hostAvailable, null) },
      )
      return
    }
    finish(hostAvailable, null)
  }

  ctx.effect(() => {
    reconcile()
    const stop = ctx.on('loader/volatile-update', () => { reconcile(true) })
    const poll = setInterval(() => { const settings = snapshot(config); if (settings.global.mode === 'system' || needsSystemDetection(normalizeProviders(settings.providers), settings.global)) reconcile() }, 30_000)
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
    stack.register(() => controller.close())
    stack.register(() => pool.close())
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
        if (route === undefined) return next()
        // The waterfall expects an AsyncIterable synchronously; the
        // pooled dispatcher resolves lazily on first pull.
        const routed = async function* () {
          const dispatcher = await route.getDispatcher()
          yield* dispatcher === undefined ? next() : router.wrap(dispatcher, next)
        }
        return routed()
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
          if (route === undefined) return call()
          return route.getDispatcher().then(dispatcher => dispatcher === undefined ? call() : router.run(dispatcher, call))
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