/**
 * Shared dispatcher pool (design G4/D5): one host-built dispatcher per
 * proxy URL (and one direct dispatcher), created lazily through the
 * Harness host factory `@deepseek-ai/dsh-http-proxy` — this package no
 * longer constructs undici agents itself. `get()` caches the creation
 * PROMISE so concurrent callers share a single creation, but a failed
 * creation is evicted immediately (no poison pill): the next `get()`
 * retries, and the failing call resolves `undefined` (unrouted, i.e.
 * the global route applies) with a throttled warning. When the host
 * package is absent every `get()` resolves `undefined` (host-missing:
 * all provider routes degrade to the global route, which is direct).
 */
import type { createRouteDispatcher } from '@deepseek-ai/dsh-http-proxy'
import { redactProxyUrl } from './proxy-url.ts'

/** A dispatcher built by the host factory. */
export type RouteDispatcher = Awaited<ReturnType<typeof createRouteDispatcher>>

/** Structural subset of the host EnvLookup this pool passes. */
export interface EnvLookupLike {
  get(name: string): { readonly value: string } | undefined
}

export type RouteDispatcherFactory = (env: EnvLookupLike) => Promise<RouteDispatcher>

export interface DispatcherPoolOptions {
  /** Loads the host factory; resolves undefined when the host does not ship it. */
  loadFactory?: () => Promise<RouteDispatcherFactory | undefined>
  warn?: (message: string) => void
  now?: () => number
}

/** Loopback hosts that must never be proxied through a pool dispatcher. */
export const POOL_LOOPBACK_NO_PROXY = '127.0.0.1,localhost,::1,[::1]'

const WARN_INTERVAL_MS = 30_000

async function loadHostFactory(): Promise<RouteDispatcherFactory | undefined> {
  try {
    const mod = await import('@deepseek-ai/dsh-http-proxy')
    return env => mod.createRouteDispatcher(env)
  } catch {
    return undefined
  }
}

/** Pool key: canonical URL text, so equivalent spellings share one dispatcher. */
function canonicalPoolKey(url: string): string {
  if (url === '') return url
  try { return new URL(url).href } catch { return url }
}

function envLookup(values: Record<string, string>): EnvLookupLike {
  return { get: name => name in values ? { value: values[name]! } : undefined }
}

export class DispatcherPool {
  private readonly cache = new Map<string, Promise<RouteDispatcher>>()
  private readonly created = new Set<RouteDispatcher>()
  private factoryPromise: Promise<RouteDispatcherFactory | undefined> | undefined
  private closed = false
  private lastWarnAt = Number.NEGATIVE_INFINITY

  constructor(private readonly options: DispatcherPoolOptions = {}) {}

  /**
   * The dispatcher for `url` ('' = direct). Resolves undefined when
   * creation fails or the host factory is missing; failures are not
   * cached, so a later call retries.
   */
  get(url: string): Promise<RouteDispatcher | undefined> {
    if (this.closed) return Promise.resolve(undefined)
    const key = canonicalPoolKey(url)
    let pending = this.cache.get(key)
    if (pending === undefined) {
      pending = this.create(url)
      this.cache.set(key, pending)
      pending.catch(() => {
        if (this.cache.get(key) === pending) this.cache.delete(key)
      })
    }
    return pending.then(
      dispatcher => dispatcher,
      () => { this.warnThrottled(url); return undefined },
    )
  }

  /**
   * Close every dispatcher created so far (plugin unload). Creations
   * still in flight when close() starts are drained too: the loop
   * repeats until both the cache and the created set stay empty.
   */
  async close(): Promise<void> {
    this.closed = true
    for (;;) {
      const pending = [...this.cache.values()]
      this.cache.clear()
      await Promise.allSettled(pending)
      const created = [...this.created]
      this.created.clear()
      await Promise.allSettled(created.map(dispatcher => (dispatcher as { close?: () => Promise<void> }).close?.()))
      if (this.cache.size === 0 && this.created.size === 0) break
    }
  }

  private async create(url: string): Promise<RouteDispatcher> {
    const factory = await this.factory()
    if (factory === undefined) throw new Error('宿主代理包不可用')
    const values: Record<string, string> = url === '' ? {} : {
      http_proxy: url, HTTP_PROXY: url,
      https_proxy: url, HTTPS_PROXY: url,
      no_proxy: POOL_LOOPBACK_NO_PROXY, NO_PROXY: POOL_LOOPBACK_NO_PROXY,
    }
    const dispatcher = await factory(envLookup(values))
    this.created.add(dispatcher)
    return dispatcher
  }

  private factory(): Promise<RouteDispatcherFactory | undefined> {
    // Never cache a failed or missing factory load: the next get()
    // retries instead of pinning this pool to host-missing forever.
    this.factoryPromise ??= (this.options.loadFactory ?? loadHostFactory)().then(
      factory => { if (factory === undefined) this.factoryPromise = undefined; return factory },
      (error: unknown) => { this.factoryPromise = undefined; throw error },
    )
    return this.factoryPromise
  }

  private warnThrottled(url: string): void {
    const now = (this.options.now ?? Date.now)()
    if (now - this.lastWarnAt < WARN_INTERVAL_MS) return
    this.lastWarnAt = now
    let label = '直连'
    if (url !== '') {
      try { label = redactProxyUrl(new URL(url)) } catch { label = '代理' }
    }
    this.options.warn?.(`代理连接池创建失败，该路由回落全局路线：${label}`)
  }
}
