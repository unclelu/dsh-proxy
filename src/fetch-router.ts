/**
 * Request-scoped transport selection.
 *
 * A provider's model call runs inside `llm/stream`; everything the adapter
 * awaits from there (SDK construction, `fetch`, retries) shares one async
 * context. The router keeps the chosen dispatcher in an AsyncLocalStorage
 * and a thin `globalThis.fetch` wrapper passes it as `init.dispatcher`, which
 * undici prefers over the global dispatcher. Outside such a scope the wrapper
 * calls the original `fetch` untouched, so every other request keeps the
 * global route (the global layer, or the launcher's env-var policy).
 *
 * A routed request goes through this package's own undici `fetch`
 * (fallback branch, pending the CI Node 24 leg of the Task 4 spike):
 * the dispatcher comes from the host factory, and a global `Request`
 * is first repacked with the native constructor so no spec field is
 * dropped (BUG-06), then unpacked field by field for undici's fetch.
 *
 * The wrapper is process-wide and reference-counted, so a plugin reload or a
 * second instance never stacks wrappers or removes one still in use.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import type { RouteDispatcher } from './dispatcher-pool.ts'

type Dispatcher = RouteDispatcher
import { undici } from './undici.ts'

const STATE_KEY = Symbol.for('dsh-proxy.fetch-router.v1')

interface Scope {
  readonly dispatcher: Dispatcher
}

interface RouterState {
  owners: number
  readonly storage: AsyncLocalStorage<Scope>
  readonly original: typeof fetch
  readonly routed: typeof fetch
  readonly descriptor: PropertyDescriptor | undefined
}

type GlobalWithRouter = typeof globalThis & { [STATE_KEY]?: RouterState }

export interface FetchRouter {
  /** Run `callback` with every `fetch` it issues sent through `dispatcher`. */
  run<T>(dispatcher: Dispatcher, callback: () => T): T
  /**
   * Wrap a lazily produced stream so that producing it and every `next()`
   * step run inside the dispatcher's scope.
   */
  wrap<T>(dispatcher: Dispatcher, factory: () => AsyncIterable<T>): AsyncIterable<T>
  /** Drop this owner's hold; the last owner restores the original `fetch`. */
  release(): void
}

function acquireState(): RouterState {
  const host = globalThis as GlobalWithRouter
  const existing = host[STATE_KEY]
  if (existing !== undefined) {
    existing.owners += 1
    return existing
  }
  if (typeof globalThis.fetch !== 'function') {
    throw new Error('@copylee/dsh-proxy: 当前 Node 运行时没有全局 fetch')
  }
  const storage = new AsyncLocalStorage<Scope>()
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
  const original = globalThis.fetch
  const routed = function fetch(input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit): Promise<Response> {
    const scope = storage.getStore()
    if (scope === undefined) return original.call(globalThis, input, init)
    return routedFetch(input, init, scope.dispatcher)
  } as typeof fetch
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    enumerable: descriptor?.enumerable ?? true,
    writable: true,
    value: routed,
  })
  const state: RouterState = { owners: 1, storage, original, routed, descriptor }
  Object.defineProperty(globalThis, STATE_KEY, { configurable: true, value: state })
  return state
}

/**
 * Repack a global `Request` through the native constructor with the
 * caller's `init` merged over it. The native constructor is the single
 * source of truth for every spec field (credentials, keepalive, cache,
 * mode, referrer, ...), so none can be dropped by a hand-copied field
 * list (BUG-06). A streamed body needs `duplex: 'half'` to be cloneable.
 */
export function repackRequest(input: Request, init?: RequestInit): Request {
  const merged = { ...init } as RequestInit & { duplex?: string }
  const body = merged.body !== undefined ? merged.body : input.body
  const streamBody = body instanceof ReadableStream
    || (body !== null && typeof body === 'object' && Symbol.asyncIterator in body)
  if (streamBody && merged.duplex === undefined) merged.duplex = 'half'
  return new Request(input, merged as RequestInit)
}

/** Unpack every spec field of a (repacked) Request for undici's fetch. */
function requestToInit(request: Request): RequestInit & { duplex?: string } {
  return {
    method: request.method,
    headers: request.headers,
    ...(request.body === null ? {} : { body: request.body, duplex: 'half' }),
    redirect: request.redirect,
    credentials: request.credentials,
    mode: request.mode,
    cache: request.cache,
    referrer: request.referrer,
    referrerPolicy: request.referrerPolicy,
    integrity: request.integrity,
    priority: (request as { priority?: "auto" | "high" | "low" }).priority,
    keepalive: request.keepalive,
    signal: request.signal,
  }
}

/** Issue one request through `dispatcher` with this package's undici fetch. */
async function routedFetch(input: Parameters<typeof fetch>[0], init: RequestInit | undefined, dispatcher: Dispatcher): Promise<Response> {
  const { fetch: undiciFetch } = undici()
  if (typeof Request !== 'undefined' && input instanceof Request) {
    const packed = repackRequest(input, init)
    return await undiciFetch(packed.url, { ...requestToInit(packed), dispatcher } as Parameters<typeof undiciFetch>[1]) as unknown as Response
  }
  return await undiciFetch(input as string | URL, { ...init, dispatcher } as Parameters<typeof undiciFetch>[1]) as unknown as Response
}

function scopedIterable<T>(storage: AsyncLocalStorage<Scope>, scope: Scope, factory: () => AsyncIterable<T>): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator](): AsyncIterator<T> {
      let iterator: AsyncIterator<T> | undefined
      const target = (): AsyncIterator<T> => {
        iterator ??= factory()[Symbol.asyncIterator]()
        return iterator
      }
      return {
        next: (...args: [] | [unknown]) => storage.run(scope, () => target().next(...args)),
        return: (value?: unknown) => storage.run(scope, async () => {
          if (iterator?.return === undefined) return { done: true as const, value: value as T }
          return await iterator.return(value)
        }),
        throw: (error?: unknown) => storage.run(scope, async () => {
          if (iterator?.throw === undefined) throw error
          return await iterator.throw(error)
        }),
      }
    },
  }
}

/** Take a hold on the process-wide fetch router. */
export function acquireFetchRouter(): FetchRouter {
  const state = acquireState()
  let released = false
  return {
    run: (dispatcher, callback) => state.storage.run({ dispatcher }, callback),
    wrap: (dispatcher, factory) => scopedIterable(state.storage, { dispatcher }, factory),
    release() {
      if (released) return
      released = true
      state.owners -= 1
      if (state.owners > 0) return
      const host = globalThis as GlobalWithRouter
      if (globalThis.fetch === state.routed) {
        if (state.descriptor === undefined) Reflect.deleteProperty(globalThis, 'fetch')
        else Object.defineProperty(globalThis, 'fetch', state.descriptor)
      }
      if (host[STATE_KEY] === state) Reflect.deleteProperty(host, STATE_KEY)
      state.storage.disable()
    },
  }
}
