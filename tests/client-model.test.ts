import { describe, expect, it } from 'vitest'
import { draftFrom, globalHint, providerRows, settingsFrom, splitHosts, validate } from '../src/client/model.ts'

describe('settings page model', () => {
  it('round-trips a stored section', () => {
    const stored = {
      global: { enabled: true, url: 'http://127.0.0.1:7890', noProxy: ['a.example', 'b.example'] },
      providers: {
        anthropic: { enabled: true, mode: 'proxy', url: 'http://127.0.0.1:7891' },
        deepseek: { enabled: true, mode: 'direct', url: '' },
        parked: { enabled: false, mode: 'proxy', url: 'http://127.0.0.1:1' },
      },
    }
    const draft = draftFrom(stored)
    expect(draft.providers).toEqual({
      anthropic: { choice: 'proxy', url: 'http://127.0.0.1:7891', models: {} },
      deepseek: { choice: 'direct', url: '', models: {} },
      parked: { choice: 'global', url: 'http://127.0.0.1:1', models: {} },
    })
    // Proxy-mode entries no longer store their own URL: they reuse the global proxy.
    expect(settingsFrom(draft)).toEqual({
      global: stored.global,
      providers: {
        anthropic: { enabled: true, mode: 'proxy', url: '' },
        deepseek: { enabled: true, mode: 'direct', url: '' },
        parked: { enabled: false, mode: 'proxy', url: 'http://127.0.0.1:1' },
      },
    })
  })

  it('drops a follow-global provider without a URL', () => {
    const settings = settingsFrom({ global: { enabled: false, url: '', noProxyText: '' }, providers: { x: { choice: 'global', url: ' ', models: {} } } })
    expect(settings.providers).toEqual({})
  })

  it('tolerates a missing or foreign section', () => {
    expect(draftFrom(undefined)).toEqual({ global: { enabled: false, url: '', noProxyText: '' }, providers: {} })
  })

  it('round-trips system mode without requiring a manual URL', () => {
    const stored = { global: { enabled: true, mode: 'system', url: '', noProxy: [] }, providers: { openai: { enabled: true, mode: 'system', url: '' } } }
    const draft = draftFrom(stored)
    expect(settingsFrom(draft)).toEqual(stored)
    expect(validate(draft)).toEqual({})
  })

  it('splits NO_PROXY text', () => {
    expect(splitHosts('a.example, b.example\nc.example;a.example')).toEqual(['a.example', 'b.example', 'c.example'])
  })

  it('never blocks on validation; the global URL problem is a hint (BUG-12)', () => {
    const bad: Parameters<typeof globalHint>[0] = {
      global: { enabled: true, url: 'socks5://x:1', noProxyText: '' },
      providers: { a: { choice: 'proxy', url: '', models: {} }, b: { choice: 'direct', url: 'nonsense', models: {} } },
    }
    expect(validate(bad)).toEqual({})
    expect(globalHint(bad)).toMatch(/SOCKS/)
    expect(globalHint({ global: { enabled: false, url: 'socks5://x:1', noProxyText: '' }, providers: {} })).toBeUndefined()
    expect(globalHint({ global: { enabled: true, url: 'http://127.0.0.1:7890', noProxyText: '' }, providers: {} })).toBeUndefined()
  })

  it('round-trips model exceptions', () => {
    const stored = {
      global: { enabled: false, url: '', noProxy: [] },
      providers: {
        openai: {
          enabled: true, mode: 'proxy', url: 'http://127.0.0.1:7890',
          models: {
            'gpt-5-mini': { enabled: true, mode: 'direct', url: '' },
            'gpt-4.1-mini': { enabled: true, mode: 'system', url: '' },
            parked: { enabled: false, mode: 'proxy', url: 'http://127.0.0.1:1' },
          },
        },
        anthropic: { enabled: false, mode: 'proxy', url: '', models: { 'claude-mini': { enabled: true, mode: 'proxy', url: 'http://127.0.0.1:7891' } } },
      },
    }
    const draft = draftFrom(stored)
    expect(draft.providers.openai?.models).toEqual({
      'gpt-5-mini': { choice: 'direct', url: '', models: {} },
      'gpt-4.1-mini': { choice: 'system', url: '', models: {} },
      parked: { choice: 'global', url: 'http://127.0.0.1:1', models: {} },
    })
    expect(settingsFrom(draft)).toEqual({
      global: { enabled: false, url: '', noProxy: [] },
      providers: {
        openai: {
          enabled: true, mode: 'proxy', url: '',
          models: {
            'gpt-5-mini': { enabled: true, mode: 'direct', url: '' },
            'gpt-4.1-mini': { enabled: true, mode: 'system', url: '' },
          },
        },
        anthropic: { enabled: false, mode: 'proxy', url: '', models: { 'claude-mini': { enabled: true, mode: 'proxy', url: '' } } },
      },
    })
  })

  it('tolerates malformed models data', () => {
    const draft = draftFrom({ providers: { x: { enabled: true, mode: 'proxy', url: '', models: { good: { mode: 'direct' }, bad: 42, weird: { mode: 'socks', url: 'http://127.0.0.1:1' } } }, y: { models: 'nope' } } })
    expect(draft.providers.x?.models).toEqual({
      good: { choice: 'direct', url: '', models: {} },
      weird: { choice: 'proxy', url: 'http://127.0.0.1:1', models: {} },
    })
    expect(draft.providers.y?.models).toEqual({})
  })

  it('proxy-mode entries never block saving, whatever URLs anyone carries', () => {
    // A valid global URL covers every proxy-mode entry, whatever URLs they carry.
    expect(validate({
      global: { enabled: false, url: 'http://127.0.0.1:7890', noProxyText: '' },
      providers: {
        a: { choice: 'proxy', url: 'socks5://x:1', models: { m1: { choice: 'proxy', url: 'socks5://x:1', models: {} }, m2: { choice: 'direct', url: 'nonsense', models: {} } } },
      },
    })).toEqual({})
    // With no global URL they still save: participation is resolved at
    // route time with a per-entry hint, never by blocking the form.
    expect(validate({
      global: { enabled: false, url: '', noProxyText: '' },
      providers: {
        a: { choice: 'proxy', url: '', models: { m1: { choice: 'proxy', url: '', models: {} }, m2: { choice: 'direct', url: 'nonsense', models: {} } } },
      },
    })).toEqual({})
  })

  it('lists registered and configured providers, suggesting the rest', () => {
    expect(providerRows(
      [{ id: 'deepseek-official', name: 'DeepSeek' }, { id: 'openai', name: 'openai' }],
      [{ provider: 'openai', displayName: 'OpenAI' }, { provider: 'anthropic', displayName: 'Anthropic' }],
      ['my-gateway', 'openai'],
    )).toEqual({
      rows: [
        { id: 'deepseek-official', name: 'DeepSeek' },
        { id: 'openai', name: 'OpenAI' },
        { id: 'my-gateway', name: 'my-gateway' },
      ],
      suggestions: [{ id: 'anthropic', name: 'Anthropic' }],
    })
  })
})
