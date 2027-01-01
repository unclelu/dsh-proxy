import { afterEach, describe, expect, it } from 'vitest'
import { createRouteDispatcher } from '@deepseek-ai/dsh-http-proxy'
import { acquireFetchRouter, repackRequest } from '../src/fetch-router.ts'
import { startProxy, startTarget, type FakeProxy, type Target } from './helpers.ts'

let target: Target | undefined
let proxy: FakeProxy | undefined
const originalFetch = globalThis.fetch

afterEach(async () => {
  await proxy?.close(); proxy = undefined
  await target?.close(); target = undefined
})

function envLookup(env: Record<string, string>) {
  return { get: (name: string) => name in env ? { value: env[name]! } : undefined }
}

describe('fetch router (G4)', () => {
  it('repacks a Request without dropping spec fields (BUG-06)', () => {
    const input = new Request('http://example.test/path?q=1', {
      method: 'POST',
      headers: { 'x-test': 'yes' },
      credentials: 'include',
      keepalive: true,
      cache: 'no-store',
      mode: 'cors',
      redirect: 'manual',
      referrer: 'http://example.test/from',
    })
    const packed = repackRequest(input, undefined)
    expect(packed.url).toBe(input.url)
    expect(packed.method).toBe('POST')
    expect(packed.credentials).toBe('include')
    expect(packed.keepalive).toBe(true)
    expect(packed.cache).toBe('no-store')
    expect(packed.mode).toBe('cors')
    expect(packed.redirect).toBe('manual')
    expect(packed.referrer).toBe('http://example.test/from')
    expect(packed.headers.get('x-test')).toBe('yes')
  })

  it('sends a routed Request (with body) through the dispatcher intact', async () => {
    target = await startTarget()
    proxy = await startProxy(target)
    const dispatcher = await createRouteDispatcher(envLookup({ HTTP_PROXY: proxy.url }))
    const router = acquireFetchRouter()
    try {
      const response = await router.run(dispatcher, () => fetch(new Request(`http://routed.invalid:${target!.port}/echo`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-route': 'g4' },
        body: JSON.stringify({ via: 'router' }),
      })))
      expect(response.status).toBe(200)
      expect(proxy!.hits).toContain('routed.invalid')
    } finally {
      router.release()
      await dispatcher.close?.()
    }
  })

  it('reference-counts owners: wrapper survives one release, restores after the last', () => {
    const a = acquireFetchRouter()
    const b = acquireFetchRouter()
    expect(globalThis.fetch).not.toBe(originalFetch)
    a.release()
    expect(globalThis.fetch).not.toBe(originalFetch)
    b.release()
    expect(globalThis.fetch).toBe(originalFetch)
  })

  it('propagates errors thrown inside a wrapped stream', async () => {
    target = await startTarget()
    proxy = await startProxy(target)
    const dispatcher = await createRouteDispatcher(envLookup({ HTTP_PROXY: proxy.url }))
    const router = acquireFetchRouter()
    try {
      const wrapped = router.wrap(dispatcher, () => (async function* () {
        yield 'first'
        throw new Error('stream boom')
      })())
      const seen: string[] = []
      await expect((async () => {
        for await (const chunk of wrapped) seen.push(chunk)
      })()).rejects.toThrow('stream boom')
      expect(seen).toEqual(['first'])
    } finally {
      router.release()
      await dispatcher.close?.()
    }
  })
})
