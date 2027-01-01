import { describe, expect, expectTypeOf, it } from 'vitest'
import { Config } from '../src/config.ts'
import type { Config as ConfigValues, GlobalProxyConfig, ProviderProxyConfig } from '../src/types.ts'

describe('Config', () => {
  it('fills defaults and exposes live references', () => {
    const config = Config({ providers: { anthropic: { url: 'http://127.0.0.1:7890' } } })
    expect(config.global.get()).toEqual({ enabled: false, mode: 'proxy', url: '', noProxy: [] })
    expect(config.providers.get()).toEqual({
      anthropic: { enabled: true, mode: 'proxy', url: 'http://127.0.0.1:7890', models: {} },
    })
  })

  it('rejects a wrong mode', () => {
    expect(() => Config({ providers: { x: { mode: 'socks' as never } } })).toThrow()
  })

  it('fills nested model defaults and rejects a wrong model mode', () => {
    const config = Config({
      providers: {
        openai: {
          mode: 'proxy', url: 'http://127.0.0.1:7890',
          models: { 'gpt-5-mini': { mode: 'direct' }, 'gpt-4.1-mini': { mode: 'proxy', url: 'http://127.0.0.1:7891' } },
        },
      },
    })
    expect(config.providers.get()).toEqual({
      openai: {
        enabled: true, mode: 'proxy', url: 'http://127.0.0.1:7890',
        models: {
          'gpt-5-mini': { enabled: true, mode: 'direct', url: '' },
          'gpt-4.1-mini': { enabled: true, mode: 'proxy', url: 'http://127.0.0.1:7891' },
        },
      },
    })
    expect(() => Config({ providers: { x: { models: { m: { mode: 'socks' as never } } } } })).toThrow()
  })

  it('marks only the outer sections volatile', () => {
    const serialized = JSON.stringify(Config.toJSON())
    expect(serialized.match(/"volatile":true/g) ?? []).toHaveLength(2)
  })

  it('exposes explicit public types instead of any (S-05)', () => {
    expectTypeOf<ConfigValues>().toMatchTypeOf<{ global: GlobalProxyConfig; providers: Record<string, ProviderProxyConfig> }>()
    expectTypeOf<ConfigValues>().not.toBeAny()
    expectTypeOf(Config).not.toBeAny()
  })

  it('serializes its schema for the Settings page with the volatile marker', () => {
    expect(JSON.stringify(Config.toJSON())).toContain('"volatile":true')
  })
})
