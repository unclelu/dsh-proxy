import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import { PROVIDER_MODELS_PATH, providerModelsRoute } from '../src/status-route.ts'

const invoke = async (route: ReturnType<typeof providerModelsRoute>, req: IncomingMessage, peer?: object) => {
  let status = 0, body = ''
  const res = { writeHead: (code: number) => { status = code }, end: (value: string) => { body = value } } as unknown as ServerResponse
  await route.handler(req, res, peer)
  return { status, body: JSON.parse(body) as any }
}

const request = (body: unknown, overrides: Record<string, unknown> = {}) => ({
  method: 'POST',
  socket: { remoteAddress: '127.0.0.1' },
  headers: { host: 'localhost:3000' },
  ...overrides,
  async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)) },
}) as unknown as IncomingMessage

const peer = { signal: new AbortController().signal }

describe('provider models bridge', () => {
  it('requires host authentication', () => {
    expect(providerModelsRoute(() => undefined).auth).toBe('required')
    expect(PROVIDER_MODELS_PATH).toBe('/api/dsh-proxy/provider-models')
  })

  it('returns id/name pairs and calls listModels as a method', async () => {
    const llm = {
      prefix: 'm:',
      async listModels(this: { prefix: string }, provider: string) {
        return [{ id: 'gpt-5', name: `${this.prefix}${provider}`, modalities: ['text'] }]
      },
    }
    const route = providerModelsRoute(() => llm)
    const { status, body } = await invoke(route, request({ provider: 'openai' }))
    expect(status).toBe(200)
    expect(body).toEqual({ ok: true, value: { models: [{ id: 'gpt-5', name: 'm:openai' }] } })
  })

  it('rejects cross-origin and non-POST requests with the error package', async () => {
    const route = providerModelsRoute(() => ({ async listModels() { return [] } }))
    const cross = await invoke(route, request({ provider: 'openai' }, { headers: { host: 'localhost:3000', origin: 'https://evil.test' } }), peer)
    expect(cross.status).toBe(403)
    expect(cross.body.ok).toBe(false)
    expect(typeof cross.body.error.message).toBe('string')
    const get = await invoke(route, request(undefined, { method: 'GET' }))
    expect(get.status).toBe(405)
    expect(get.body.ok).toBe(false)
  })

  it('validates the request body', async () => {
    const route = providerModelsRoute(() => ({ async listModels() { return [] } }))
    expect((await invoke(route, request('not json'))).status).toBe(400)
    expect((await invoke(route, request({ provider: '' }))).status).toBe(400)
    expect((await invoke(route, request({ provider: '   ' }))).status).toBe(400)
    expect((await invoke(route, request({ provider: 'x'.repeat(257) }))).status).toBe(400)
    expect((await invoke(route, request({ provider: 'a\u0007b' }))).status).toBe(400)
    expect((await invoke(route, request('x'.repeat(17 * 1024)))).status).toBe(400)
  })

  it('degrades a throwing listModels to an empty list with a redacted error', async () => {
    const route = providerModelsRoute(() => ({
      async listModels() { throw new Error(`fetch http://user:secret@127.0.0.1:9 failed ${'x'.repeat(400)}`) },
    }))
    const { status, body } = await invoke(route, request({ provider: 'openai' }))
    expect(status).toBe(200)
    expect(body.value.models).toEqual([])
    expect(body.value.error).not.toContain('secret')
    expect(body.value.error.length).toBeLessThanOrEqual(256)
  })

  it('reports a missing service as 500 with the error package', async () => {
    const route = providerModelsRoute(() => undefined)
    const { status, body } = await invoke(route, request({ provider: 'openai' }))
    expect(status).toBe(500)
    expect(body.ok).toBe(false)
    expect(typeof body.error.message).toBe('string')
  })
})
