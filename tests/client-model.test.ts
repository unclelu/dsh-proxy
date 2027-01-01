import { describe, expect, it } from 'vitest'
import { draftFrom, globalHint, isProviderId, providerRows, settingsFrom, splitHosts, validate } from '../src/client/model.ts'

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
    // Saving writes canonical values only: no enabled/url keys, no legacy proxy mode (G5).
    expect(settingsFrom(draft)).toEqual({
      global: stored.global,
      providers: {
        anthropic: { mode: 'global-url' },
        deepseek: { mode: 'direct' },
        parked: { mode: 'follow-global' },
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
    expect(settingsFrom(draft)).toEqual({
      global: stored.global,
      providers: { openai: { mode: 'system' } },
    })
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
    expect(globalHint({ global: { enabled: false, url: 'http://x:1', noProxyText: '' }, providers: { a: { choice: 'proxy', url: '', models: {} } } })).toBe('全局手动代理未开启')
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
          mode: 'global-url',
          models: {
            'gpt-5-mini': { mode: 'direct' },
            'gpt-4.1-mini': { mode: 'system' },
          },
        },
        anthropic: { mode: 'follow-global', models: { 'claude-mini': { mode: 'global-url' } } },
      },
    })
  })

  it('tolerates malformed models data', () => {
    const draft = draftFrom({ providers: { x: { enabled: true, mode: 'proxy', url: '', models: { good: { mode: 'direct' }, bad: 42, weird: { mode: 'socks', url: 'http://127.0.0.1:1' } } }, y: { models: 'nope' } } })
    expect(draft.providers.x?.models).toEqual({
      good: { choice: 'direct', url: '', models: {} },
      weird: { choice: 'global', url: 'http://127.0.0.1:1', models: {} },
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

  it('writes only canonical values on save (G5)', () => {
    const settings = settingsFrom({
      global: { enabled: false, url: 'http://127.0.0.1:7890', noProxyText: '' },
      providers: {
        a: { choice: 'proxy', url: 'http://127.0.0.1:9999', models: { m: { choice: 'system', url: 'x', models: {} }, off: { choice: 'global', url: '', models: {} } } },
        b: { choice: 'direct', url: 'http://127.0.0.1:9999', models: {} },
        c: { choice: 'global', url: 'http://127.0.0.1:9999', models: {} },
      },
    })
    const canonical = ['follow-global', 'global-url', 'direct', 'system']
    for (const entry of Object.values(settings.providers)) {
      expect(entry).not.toHaveProperty('enabled')
      expect(entry).not.toHaveProperty('url')
      expect(canonical).toContain(entry.mode)
      for (const model of Object.values(entry.models ?? {})) {
        expect(model).not.toHaveProperty('enabled')
        expect(model).not.toHaveProperty('url')
        expect(canonical).toContain(model.mode)
      }
    }
    // follow-global model drafts do not materialize as exceptions
    expect(settings.providers.a?.models).toEqual({ m: { mode: 'system' } })
    expect(settings.providers.c).toEqual({ mode: 'follow-global' })
  })

  it('saves a global-url entry while the global proxy is off (BUG-12)', () => {
    const draft: Parameters<typeof settingsFrom>[0] = {
      global: { enabled: false, url: 'http://127.0.0.1:7890', noProxyText: '' },
      providers: { a: { choice: 'proxy', url: '', models: {} } },
    }
    expect(validate(draft)).toEqual({})
    expect(settingsFrom(draft).providers.a).toEqual({ mode: 'global-url' })
  })

  it('accepts provider ids trimmed, any case, 1-64 chars, no whitespace or controls (BUG-10)', () => {
    expect(isProviderId('OpenAI')).toBe(true)
    expect(isProviderId('  OpenAI  ')).toBe(true)
    expect(isProviderId('a')).toBe(true)
    expect(isProviderId('a'.repeat(64))).toBe(true)
    expect(isProviderId('a'.repeat(65))).toBe(false)
    expect(isProviderId('')).toBe(false)
    expect(isProviderId('   ')).toBe(false)
    expect(isProviderId('a b')).toBe(false)
    expect(isProviderId('a\tb')).toBe(false)
    expect(isProviderId('a\u0007b')).toBe(false)
    expect(isProviderId('a/b')).toBe(false)
    expect(isProviderId('_lead')).toBe(true)
  })

  it('reads canonical modes back into drafts', () => {
    const draft = draftFrom({ providers: {
      a: { mode: 'follow-global' },
      b: { mode: 'global-url' },
      c: { mode: 'direct' },
      d: { mode: 'system' },
    } })
    expect(draft.providers.a?.choice).toBe('global')
    expect(draft.providers.b?.choice).toBe('proxy')
    expect(draft.providers.c?.choice).toBe('direct')
    expect(draft.providers.d?.choice).toBe('system')
  })
})
