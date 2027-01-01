import { describe, expect, it } from 'vitest'
import { Readable } from 'node:stream'
import { providerModelsRoute, statusRoute } from '../src/status-route.ts'

function fakeReq(body?: string, chunks?: Buffer[]) {
  const stream = chunks !== undefined
    ? Readable.from(chunks)
    : Readable.from(body === undefined ? [] : [Buffer.from(body)])
  return Object.assign(stream, {
    method: 'POST',
    headers: { host: '127.0.0.1' },
    socket: { remoteAddress: '127.0.0.1' },
  })
}

function fakeRes() {
  const res = {
    status: 0,
    body: '',
    writeHead(status: number) { res.status = status },
    end(body?: string) { res.body = body ?? '' },
  }
  return res
}

describe('endpoint framework (G4, BUG-05)', () => {
  it('turns a throwing detect into a 500 error packet instead of rejecting', async () => {
    const route = statusRoute(async () => { throw new Error('detect boom http://alice:s3cret@127.0.0.1:7890') })
    const res = fakeRes()
    await route.handler(fakeReq() as never, res as never, undefined)
    expect(res.status).toBe(500)
    const packet = JSON.parse(res.body) as { ok: boolean; error: { message: string } }
    expect(packet.ok).toBe(false)
    expect(packet.error.message).toContain('detect boom')
    expect(packet.error.message).not.toContain('s3cret')
  })

  it('rejects an oversized models body with 400', async () => {
    const route = providerModelsRoute(() => undefined)
    const res = fakeRes()
    await route.handler(fakeReq(undefined, [Buffer.alloc(17 * 1024)]) as never, res as never, undefined)
    expect(res.status).toBe(400)
    expect(res.body).toContain('请求体过大')
  })

  it('rejects an invalid provider id with 400', async () => {
    const route = providerModelsRoute(() => ({ listModels: async () => [] }))
    const res = fakeRes()
    await route.handler(fakeReq(JSON.stringify({ provider: '' })) as never, res as never, undefined)
    expect(res.status).toBe(400)
    expect(res.body).toContain('provider 无效')
  })
})
