import { describe, expect, it } from 'vitest'
import { createRouteTable, modelRouteKey } from '../src/provider-routes.ts'
import { DispatcherPool } from '../src/dispatcher-pool.ts'

const proxy = 'http://127.0.0.1:7891'
const pool = new DispatcherPool()

describe('createRouteTable with model exceptions', () => {
  it('shares one dispatcher between a provider route and a model route on the same URL', async () => {
    const { table, issues } = createRouteTable({
      openai: { enabled: true, mode: 'proxy', url: proxy, models: { 'gpt-5': { enabled: true, mode: 'proxy', url: proxy } } },
    }, pool)
    expect(issues).toEqual([])
    expect(await table.routes.get(modelRouteKey('openai', 'gpt-5'))!.getDispatcher()).toBe(await table.routes.get('openai')!.getDispatcher())
    await table.close()
  })

  it('shares the direct dispatcher and keeps model exceptions of a disabled provider', async () => {
    const { table } = createRouteTable({
      openai: { enabled: false, mode: 'direct', url: '', models: { 'gpt-5-mini': { enabled: true, mode: 'direct', url: '' }, off: { enabled: false, mode: 'proxy', url: proxy } } },
    }, pool)
    expect(table.routes.has('openai')).toBe(false)
    expect(table.routes.has(modelRouteKey('openai', 'gpt-5-mini'))).toBe(true)
    expect(table.routes.has(modelRouteKey('openai', 'off'))).toBe(false)
    await table.close()
  })

  it('reports a bad model URL as a model issue and skips only that entry', async () => {
    const { table, issues } = createRouteTable({
      openai: { enabled: true, mode: 'proxy', url: proxy, models: { bad: { enabled: true, mode: 'proxy', url: 'socks5://127.0.0.1:1080' } } },
    }, pool)
    expect(issues).toHaveLength(1)
    expect(issues[0]!.provider).toBe('openai')
    expect(issues[0]!.model).toBe('bad')
    expect(issues[0]!.message).toContain('SOCKS')
    expect(table.routes.has('openai')).toBe(true)
    expect(table.routes.has(modelRouteKey('openai', 'bad'))).toBe(false)
    await table.close()
  })
})
