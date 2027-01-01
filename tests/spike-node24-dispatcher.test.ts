/**
 * Task 4 spike gate: the host route dispatcher factory must interoperate
 * with this plugin runtime on every supported Node leg before Task 6 may
 * drop the direct undici dependency. This file runs everywhere `pnpm test`
 * runs; the Node 24 leg in CI is the authoritative gate (local runs prove
 * only the local runtime). Do not remove undici while this is red on CI 24.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createRouteDispatcher } from "@deepseek-ai/dsh-http-proxy"
import { startProxy, startTarget, type FakeProxy, type Target } from "./helpers.ts"

let target: Target
let proxy: FakeProxy

beforeAll(async () => {
  target = await startTarget()
  proxy = await startProxy(target)
})
afterAll(async () => { await Promise.all([proxy.close(), target.close()]) })

const targetUrl = () => `http://127.0.0.1:${target.port}/spike`

/** The host EnvLookup returns `{ value }` entries (or undefined), not strings. */
function envLookup(env: Record<string, string>) {
  return { get: (name: string) => (env[name] === undefined ? undefined : { value: env[name] }) }
}

async function fetchVia(env: Record<string, string>, url = targetUrl()): Promise<{ status: number; body: string }> {
  const dispatcher = await createRouteDispatcher(envLookup(env))
  try {
    const response = await fetch(url, { dispatcher } as RequestInit)
    return { status: response.status, body: await response.text() }
  } finally {
    await dispatcher.close?.()
  }
}

describe("host createRouteDispatcher spike", () => {
  it("connects directly when no proxy env is set", async () => {
    const before = proxy.hits.length
    const result = await fetchVia({})
    expect(result.status).toBe(200)
    expect(result.body).toContain("ok")
    expect(proxy.hits.length).toBe(before)
  })

  it("routes through the env proxy when HTTP_PROXY is set", async () => {
    // A non-loopback name: the host always bypasses loopback hosts, and the
    // fake proxy forwards to the target whatever host is named.
    const result = await fetchVia({ HTTP_PROXY: proxy.url }, `http://spike.invalid:${target.port}/spike`)
    expect(result.status).toBe(200)
    expect(proxy.hits).toContain("spike.invalid")
  })

  it("bypasses the proxy for NO_PROXY loopback hosts", async () => {
    const before = proxy.hits.length
    const result = await fetchVia({ HTTP_PROXY: proxy.url, NO_PROXY: "127.0.0.1" })
    expect(result.status).toBe(200)
    expect(proxy.hits.length).toBe(before)
  })
})
