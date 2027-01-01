import { describe, expect, it } from 'vitest'
import { DispatcherPool, type RouteDispatcher } from '../src/dispatcher-pool.ts'

function fakeDispatcher(closed: { count: number }): RouteDispatcher {
  return { close: async () => { closed.count += 1 } } as unknown as RouteDispatcher
}

describe('dispatcher pool (G4)', () => {
  it('creates one dispatcher per URL under concurrency', async () => {
    let calls = 0
    const closed = { count: 0 }
    const pool = new DispatcherPool({
      loadFactory: async () => async () => { calls += 1; return fakeDispatcher(closed) },
    })
    const [a, b, c] = await Promise.all([pool.get('http://127.0.0.1:7890'), pool.get('http://127.0.0.1:7890'), pool.get('http://127.0.0.1:7890')])
    expect(calls).toBe(1)
    expect(a).toBe(b)
    expect(b).toBe(c)
    await pool.close()
    expect(closed.count).toBe(1)
  })

  it('does not cache a creation failure (no poison pill)', async () => {
    let attempts = 0
    const closed = { count: 0 }
    const pool = new DispatcherPool({
      loadFactory: async () => async () => {
        attempts += 1
        if (attempts === 1) throw new Error('factory boom')
        return fakeDispatcher(closed)
      },
      warn: () => {},
    })
    await expect(pool.get('http://127.0.0.1:7890')).resolves.toBeUndefined()
    await expect(pool.get('http://127.0.0.1:7890')).resolves.toBeDefined()
    expect(attempts).toBe(2)
    await pool.close()
  })

  it('builds proxy and direct dispatchers through distinct envs', async () => {
    const envs: Array<Record<string, string>> = []
    const pool = new DispatcherPool({
      loadFactory: async () => async env => {
        const record: Record<string, string> = {}
        for (const name of ['http_proxy', 'HTTP_PROXY', 'no_proxy', 'NO_PROXY']) {
          const entry = env.get(name)
          if (entry !== undefined) record[name] = entry.value
        }
        envs.push(record)
        return fakeDispatcher({ count: 0 })
      },
    })
    await pool.get('http://127.0.0.1:7890')
    await pool.get('')
    expect(envs[0]).toMatchObject({ HTTP_PROXY: 'http://127.0.0.1:7890' })
    expect(envs[0]!.NO_PROXY).toContain('127.0.0.1')
    expect(envs[1]).toEqual({})
    await pool.close()
  })

  it('resolves undefined for every URL when the host factory is missing', async () => {
    const pool = new DispatcherPool({ loadFactory: async () => undefined })
    await expect(pool.get('http://127.0.0.1:7890')).resolves.toBeUndefined()
    await pool.close()
  })

  it('retries a rejected factory load instead of caching it', async () => {
    let loads = 0
    const closed = { count: 0 }
    const pool = new DispatcherPool({
      loadFactory: async () => {
        loads += 1
        if (loads === 1) throw new Error('load boom')
        return async () => fakeDispatcher(closed)
      },
      warn: () => {},
    })
    await expect(pool.get('http://127.0.0.1:7890')).resolves.toBeUndefined()
    await expect(pool.get('http://127.0.0.1:7890')).resolves.toBeDefined()
    expect(loads).toBe(2)
    await pool.close()
  })

  it('closes dispatchers created while close() is in flight and refuses later gets', async () => {
    const closed = { count: 0 }
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    const pool = new DispatcherPool({
      loadFactory: async () => async () => { await gate; return fakeDispatcher(closed) },
    })
    const pending = pool.get('http://127.0.0.1:7890')
    const closing = pool.close()
    release()
    await pending
    await closing
    expect(closed.count).toBe(1)
    await expect(pool.get('http://127.0.0.1:7890')).resolves.toBeUndefined()
  })
})
