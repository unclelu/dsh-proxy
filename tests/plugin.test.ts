import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { apply, Config } from '../src/index.ts'
import {
  adapterStream, collect, fakeContext, liveConfig, startProxy, startTarget, tick,
  type FakeProxy, type Target,
} from './helpers.ts'

// BUG-03 tracking: wrap every created route table so tests can assert close() calls.
const createdTables: import('../src/provider-routes.ts').RouteTable[] = []
const closedTables = new Set<import('../src/provider-routes.ts').RouteTable>()
vi.mock('../src/provider-routes.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/provider-routes.ts')>()
  return {
    ...actual,
    createRouteTable: (providers: Parameters<typeof actual.createRouteTable>[0], pool: Parameters<typeof actual.createRouteTable>[1]) => {
      const result = actual.createRouteTable(providers, pool)
      const originalClose = result.table.close.bind(result.table)
      result.table.close = async () => { closedTables.add(result.table); await originalClose() }
      createdTables.push(result.table)
      return result
    },
  }
})

let target: Target
let globalProxy: FakeProxy
let providerProxy: FakeProxy
const originalFetch = globalThis.fetch

beforeAll(async () => {
  target = await startTarget()
  globalProxy = await startProxy(target)
  providerProxy = await startProxy(target)
})
afterAll(async () => { await Promise.all([globalProxy.close(), providerProxy.close(), target.close()]) })
afterEach(() => { globalProxy.hits.length = 0; providerProxy.hits.length = 0; providerProxy.auth.length = 0 })

describe('@copylee/dsh-proxy', () => {
  it('sends proxy-mode providers through the global proxy and the rest through the global layer', async () => {
    const ctx = fakeContext()
    apply(ctx, Config({
      global: { enabled: true, url: globalProxy.url },
      providers: {
        anthropic: { url: providerProxy.url },
        deepseek: { mode: 'direct' },
        disabled: { enabled: false, url: providerProxy.url },
      },
    }))
    await tick()

    // Interleave two streams to prove the route follows each request's own context.
    const anthropic = ctx.stream({ provider: 'anthropic' }, adapterStream('http://api.anthropic.test/v1/messages'))
    const openai = ctx.stream({ provider: 'openai' }, adapterStream('http://api.openai.test/v1/chat'))
    const [x, y] = await Promise.all([collect(anthropic), collect(openai)])
    expect(x).toEqual(['ok api.anthropic.test'])
    expect(y).toEqual(['ok api.openai.test'])
    // The provider's own stored URL is ignored: proxy mode reuses the global proxy.
    expect(providerProxy.hits).toEqual([])
    expect([...globalProxy.hits].sort()).toEqual(['api.anthropic.test', 'api.openai.test'])

    // A disabled entry falls back to the global route.
    await collect(ctx.stream({ provider: 'disabled' }, adapterStream('http://api.disabled.test/')))
    expect(globalProxy.hits).toContain('api.disabled.test')

    // `direct` bypasses the global proxy: a fake host cannot resolve without it.
    await expect(collect(ctx.stream({ provider: 'deepseek' }, adapterStream('http://api.deepseek.test/')))).rejects.toThrow()
    expect(globalProxy.hits).not.toContain('api.deepseek.test')

    // Plain fetch outside any model call keeps the global route.
    await fetch('http://search.example.test/')
    expect(globalProxy.hits).toContain('search.example.test')

    await ctx.dispose()
    expect(globalThis.fetch).toBe(originalFetch)
  })

  it('handles Request objects and POST bodies inside a routed call', async () => {
    const ctx = fakeContext()
    apply(ctx, Config({ global: { enabled: true, url: providerProxy.url }, providers: { anthropic: { mode: 'proxy' } } }))
    const stream = ctx.stream({ provider: 'anthropic' }, () => (async function* () {
      const byRequest = await fetch(new Request('http://api.anthropic.test/a', { method: 'POST', body: '{"x":1}', headers: { 'content-type': 'application/json' } }))
      yield await byRequest.text()
      const byInit = await fetch('http://api.anthropic.test/b', { method: 'POST', body: JSON.stringify({ y: 2 }) })
      yield byInit.status
    })())
    expect(await collect(stream)).toEqual(['ok api.anthropic.test', 200])
    expect(providerProxy.hits).toEqual(['api.anthropic.test', 'api.anthropic.test'])
    await ctx.dispose()
  })

  it('routes model discovery for a provider through that provider', async () => {
    const ctx = fakeContext()
    apply(ctx, Config({ global: { enabled: true, url: providerProxy.url }, providers: { anthropic: { mode: 'proxy' } } }))
    await ctx.llm.discoverModels('llm-pi-ai', { provider: 'anthropic', baseURL: 'http://api.anthropic.test/v1/models' })
    expect(providerProxy.hits).toEqual(['api.anthropic.test'])
    await ctx.dispose()
  })

  it('passes proxy credentials from the URL', async () => {
    const ctx = fakeContext()
    const withAuth = providerProxy.url.replace('http://', 'http://alice:s3cret@')
    apply(ctx, Config({ global: { enabled: true, url: withAuth }, providers: { anthropic: { mode: 'proxy' } } }))
    await collect(ctx.stream({ provider: 'anthropic' }, adapterStream('http://api.anthropic.test/')))
    expect(providerProxy.auth).toEqual([`Basic ${Buffer.from('alice:s3cret').toString('base64')}`])
    expect(ctx.logs.join('\n')).not.toContain('s3cret')
    await ctx.dispose()
  })

  it('applies a Settings edit on loader/volatile-update without a remount', async () => {
    const ctx = fakeContext()
    const live = liveConfig({ global: { enabled: false, url: '', noProxy: [] }, providers: {} })
    apply(ctx, live.config)
    await tick()
    await expect(fetch('http://api.openai.test/')).rejects.toThrow()

    live.set({
      global: { enabled: true, url: globalProxy.url, noProxy: [] },
      providers: { anthropic: { enabled: true, mode: 'proxy', url: providerProxy.url } },
    })
    ctx.emit('loader/volatile-update', [['global'], ['providers']])
    await tick()
    await fetch('http://api.openai.test/')
    await collect(ctx.stream({ provider: 'anthropic' }, adapterStream('http://api.anthropic.test/')))
    expect(globalProxy.hits).toEqual(['api.openai.test', 'api.anthropic.test'])
    expect(providerProxy.hits).toEqual([])

    live.set({ global: { enabled: false, url: '', noProxy: [] }, providers: {} })
    ctx.emit('loader/volatile-update', [['global'], ['providers']])
    await tick()
    await expect(fetch('http://api.openai.test/')).rejects.toThrow()
    await ctx.dispose()
  })

  it('routes one model direct while its siblings use the global proxy', async () => {
    const ctx = fakeContext()
    apply(ctx, Config({
      global: { enabled: true, url: globalProxy.url },
      providers: { anthropic: { mode: 'proxy', url: providerProxy.url, models: { 'claude-mini': { mode: 'direct' } } } },
    }))
    await tick()
    await expect(collect(ctx.stream({ provider: 'anthropic', model: 'claude-mini' }, adapterStream('http://api.anthropic.test/')))).rejects.toThrow()
    expect(providerProxy.hits).toEqual([])
    expect(globalProxy.hits).toEqual([])
    await collect(ctx.stream({ provider: 'anthropic', model: 'claude-full' }, adapterStream('http://api.anthropic.test/')))
    expect(globalProxy.hits).toEqual(['api.anthropic.test'])
    expect(providerProxy.hits).toEqual([])
    await ctx.dispose()
  })

  it('routes one model through the global proxy while the provider is direct', async () => {
    const ctx = fakeContext()
    apply(ctx, Config({
      global: { enabled: true, url: providerProxy.url },
      providers: { anthropic: { mode: 'direct', models: { 'claude-mini': { mode: 'proxy', url: globalProxy.url } } } },
    }))
    await tick()
    await collect(ctx.stream({ provider: 'anthropic', model: 'claude-mini' }, adapterStream('http://api.anthropic.test/')))
    expect(providerProxy.hits).toEqual(['api.anthropic.test'])
    await expect(collect(ctx.stream({ provider: 'anthropic', model: 'claude-full' }, adapterStream('http://api.anthropic.test/')))).rejects.toThrow()
    expect(providerProxy.hits).toEqual(['api.anthropic.test'])
    await ctx.dispose()
  })

  it('keeps model exceptions alive when the provider is disabled', async () => {
    const ctx = fakeContext()
    apply(ctx, Config({
      global: { enabled: true, url: globalProxy.url },
      providers: { anthropic: { enabled: false, url: providerProxy.url, models: { 'claude-mini': { mode: 'direct' } } } },
    }))
    await tick()
    // The model's direct exception still applies even though the provider entry is disabled.
    await expect(collect(ctx.stream({ provider: 'anthropic', model: 'claude-mini' }, adapterStream('http://api.anthropic.test/')))).rejects.toThrow()
    expect(globalProxy.hits).toEqual([])
    expect(providerProxy.hits).toEqual([])
    await collect(ctx.stream({ provider: 'anthropic', model: 'claude-full' }, adapterStream('http://api.anthropic.test/')))
    expect(globalProxy.hits).toEqual(['api.anthropic.test'])
    await ctx.dispose()
  })

  it('sends proxy-mode entries through the global proxy regardless of their stored URLs', async () => {
    const ctx = fakeContext()
    apply(ctx, Config({
      global: { enabled: true, url: globalProxy.url },
      providers: { anthropic: { mode: 'proxy', url: providerProxy.url, models: { 'claude-mini': { mode: 'proxy', url: 'socks5://127.0.0.1:1080' } } } },
    }))
    await tick()
    await collect(ctx.stream({ provider: 'anthropic', model: 'claude-mini' }, adapterStream('http://api.anthropic.test/')))
    expect(globalProxy.hits).toEqual(['api.anthropic.test'])
    expect(providerProxy.hits).toEqual([])
    await collect(ctx.stream({ provider: 'anthropic', model: 'claude-full' }, adapterStream('http://api.anthropic.test/')))
    expect(globalProxy.hits).toEqual(['api.anthropic.test', 'api.anthropic.test'])
    expect(providerProxy.hits).toEqual([])
    await ctx.dispose()
  })

  it('applies a model exception added by a volatile update', async () => {
    const ctx = fakeContext()
    const live = liveConfig({ global: { enabled: true, url: providerProxy.url, noProxy: [] }, providers: { anthropic: { enabled: true, mode: 'proxy', url: providerProxy.url, models: {} } } })
    apply(ctx, live.config)
    await tick()
    await collect(ctx.stream({ provider: 'anthropic', model: 'claude-mini' }, adapterStream('http://api.anthropic.test/')))
    expect(providerProxy.hits).toEqual(['api.anthropic.test'])
    live.set({ providers: { anthropic: { enabled: true, mode: 'proxy', url: providerProxy.url, models: { 'claude-mini': { enabled: true, mode: 'direct', url: '' } } } } })
    ctx.emit('loader/volatile-update', [['providers']])
    await tick()
    await expect(collect(ctx.stream({ provider: 'anthropic', model: 'claude-mini' }, adapterStream('http://api.anthropic.test/')))).rejects.toThrow()
    expect(providerProxy.hits).toEqual(['api.anthropic.test'])
    await ctx.dispose()
  })

  it('skips an invalid provider entry with a warning', async () => {
    const ctx = fakeContext()
    apply(ctx, Config({ global: { enabled: true, url: 'socks5://127.0.0.1:1080' }, providers: { bad: { mode: 'proxy' } } }))
    expect(ctx.logs.join('\n')).toMatch(/bad 的代理未生效.*SOCKS/)
    await ctx.dispose()
  })
})


it('routes provider system mode independently of the global manual proxy', async () => {
  const before = process.env.HTTPS_PROXY
  process.env.HTTPS_PROXY = providerProxy.url
  const ctx = fakeContext()
  try {
    apply(ctx, Config({ global: { enabled: true, url: globalProxy.url }, providers: { openai: { mode: 'system', url: '' } } }))
    await tick(200)
    await collect(ctx.stream({ provider: 'openai' }, adapterStream('http://api.openai.test/')))
    expect(providerProxy.hits).toEqual(['api.openai.test'])
    expect(globalProxy.hits).toEqual([])
    await fetch('http://search.example.test/')
    expect(globalProxy.hits).toEqual(['search.example.test'])
  } finally {
    await ctx.dispose()
    if (before === undefined) delete process.env.HTTPS_PROXY
    else process.env.HTTPS_PROXY = before
  }
})

it('routes a model-level system exception independently of the provider mode', async () => {
  const before = process.env.HTTPS_PROXY
  process.env.HTTPS_PROXY = providerProxy.url
  const ctx = fakeContext()
  try {
    apply(ctx, Config({
      global: { enabled: true, url: globalProxy.url },
      providers: { openai: { mode: 'proxy', url: globalProxy.url, models: { 'gpt-x': { mode: 'system' } } } },
    }))
    await tick(200)
    await collect(ctx.stream({ provider: 'openai', model: 'gpt-x' }, adapterStream('http://api.openai.test/')))
    expect(providerProxy.hits).toEqual(['api.openai.test'])
    await collect(ctx.stream({ provider: 'openai', model: 'gpt-y' }, adapterStream('http://api.openai.test/')))
    expect(globalProxy.hits).toEqual(['api.openai.test'])
  } finally {
    await ctx.dispose()
    if (before === undefined) delete process.env.HTTPS_PROXY
    else process.env.HTTPS_PROXY = before
  }
})

  it("BUG-03: unload force-closes retired route tables instead of leaking them", async () => {
    const ctx = fakeContext()
    const before = createdTables.length
    const live = liveConfig({
      global: { enabled: true, url: globalProxy.url, noProxy: [] },
      providers: { anthropic: { enabled: true, mode: 'proxy', url: '' } },
    })
    apply(ctx, live.config)
    await tick()
    await collect(ctx.stream({ provider: 'anthropic' }, adapterStream('http://api.anthropic.test/first')))
    expect(globalProxy.hits).toContain('api.anthropic.test')
    live.set({ providers: {} })
    ctx.emit('loader/volatile-update', [['providers']])
    await tick()
    await ctx.dispose()
    // before: initial empty table; before+1: anthropic table A, retired by the edit above.
    const retiredA = createdTables[before + 1]
    expect(retiredA).toBeDefined()
    expect(closedTables.has(retiredA!)).toBe(true)
  })
