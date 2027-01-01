import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { GlobalController } from "../src/global-controller.ts"
import { computeDesiredGlobalState } from "../src/semantics.ts"
import { startProxy, startTarget, type FakeProxy, type Target } from "./helpers.ts"

let target: Target
let a: FakeProxy
let b: FakeProxy
const warnings: string[] = []
const infos: string[] = []

beforeAll(async () => {
  target = await startTarget()
  a = await startProxy(target)
  b = await startProxy(target)
})
afterAll(async () => { await Promise.all([a.close(), b.close(), target.close()]) })
afterEach(() => { a.hits.length = 0; b.hits.length = 0; warnings.length = 0; infos.length = 0 })

const controller = (extra: { loadHttpProxy?: () => Promise<undefined> } = {}) => new GlobalController({
  info: message => { infos.push(message) },
  warn: message => { warnings.push(message) },
  ...extra,
})

const manual = (url: string, noProxy: string[] = []) =>
  computeDesiredGlobalState({ enabled: true, url, noProxy }, null, true)

describe("GlobalController", () => {
  it("routes fetch through the proxy, switches, and restores on close", async () => {
    const global = controller()
    const before = process.env.HTTPS_PROXY
    await global.transition(manual(a.url))
    expect(await (await fetch("http://api.example.test/v1")).text()).toBe("ok api.example.test")
    expect(a.hits).toEqual(["api.example.test"])

    await global.transition(manual(b.url))
    await fetch("http://api.example.test/v1")
    expect(b.hits).toEqual(["api.example.test"])
    expect(a.hits).toHaveLength(1)

    await global.close()
    await expect(fetch("http://api.example.test/v1")).rejects.toThrow()
    expect(b.hits).toHaveLength(1)
    expect(process.env.HTTPS_PROXY).toBe(before)
  })

  it("keeps loopback and NO_PROXY hosts direct", async () => {
    const global = controller()
    await global.transition(manual(a.url, ["direct.example.test"]))
    expect(await (await fetch(`http://127.0.0.1:${String(target.port)}/`)).text()).toContain("ok")
    await expect(fetch("http://direct.example.test/")).rejects.toThrow()
    expect(a.hits).toEqual([])
    await global.close()
  })

  it("reports an unusable URL once and stays off (BUG-04 dedup before warning)", async () => {
    const global = controller()
    const invalid = manual("socks5://127.0.0.1:7891")
    await global.transition(invalid)
    await global.transition(invalid)
    await global.transition(invalid)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/SOCKS/)
    await expect(fetch("http://api.example.test/")).rejects.toThrow()
    await global.transition(computeDesiredGlobalState({ enabled: false, url: "", noProxy: [] }, null, true))
    await global.close()
  })

  it("re-arms the anomaly warning after leaving and re-entering the state", async () => {
    const global = controller()
    const unavailable = computeDesiredGlobalState(
      { enabled: true, mode: "system", url: "", noProxy: [] }, null, true)
    const off = computeDesiredGlobalState({ enabled: false, url: "", noProxy: [] }, null, true)
    await global.transition(unavailable)
    await global.transition(unavailable)
    await global.transition(off)
    await global.transition(unavailable)
    expect(warnings).toHaveLength(2)
    await global.close()
  })

  it("host-missing installs nothing and warns once", async () => {
    const global = controller({ loadHttpProxy: async () => undefined })
    const desired = computeDesiredGlobalState({ enabled: true, url: a.url, noProxy: [] }, null, false)
    await global.transition(desired)
    await global.transition(desired)
    expect(warnings).toHaveLength(1)
    await expect(fetch("http://api.example.test/")).rejects.toThrow()
    expect(a.hits).toEqual([])
    await global.close()
  })

  it("retries the same desired state after a throwing dispose", async () => {
    let installs = 0
    let disposeBoom = true
    const global = controller({
      loadHttpProxy: async () => ({
        installProxyFromEnvironment: async () => {
          installs += 1
          return async () => {
            if (disposeBoom) { disposeBoom = false; throw new Error("dispose boom") }
          }
        },
      } as never),
    })
    await global.transition(manual(a.url))
    await expect(global.transition(manual(b.url))).rejects.toThrow(/dispose boom/)
    await global.transition(manual(b.url))
    expect(installs).toBe(2)
    await global.close()
  })

  it("restores the proxy environment snapshot when install throws (BUG-13)", async () => {
    const saved = process.env.HTTP_PROXY
    process.env.HTTP_PROXY = "keep-me"
    try {
      const global = controller({
        loadHttpProxy: async () => ({
          installProxyFromEnvironment: async () => {
            process.env.HTTP_PROXY = "polluted"
            delete process.env.HTTPS_PROXY
            throw new Error("install boom")
          },
        } as never),
      })
      await global.transition(manual(a.url))
      expect(process.env.HTTP_PROXY).toBe("keep-me")
      expect(warnings.join("\n")).toMatch(/install boom/)
      await global.close()
    } finally {
      if (saved === undefined) delete process.env.HTTP_PROXY
      else process.env.HTTP_PROXY = saved
    }
  })

  it("switches system routes as detection changes, then releases", async () => {
    let detected: { url: string; source: string } | null = { url: a.url, source: "test" }
    const global = controller()
    const cfg = { enabled: true, mode: "system" as const, url: "", noProxy: [] }
    try {
      await global.transition(computeDesiredGlobalState(cfg, detected, true))
      await fetch("http://api.example.test/")
      expect(a.hits).toEqual(["api.example.test"])
      detected = { url: b.url, source: "test" }
      await global.transition(computeDesiredGlobalState(cfg, detected, true))
      await fetch("http://api.example.test/")
      expect(b.hits).toEqual(["api.example.test"])
      detected = null
      await global.transition(computeDesiredGlobalState(cfg, detected, true))
      await expect(fetch("http://api.example.test/")).rejects.toThrow()
    } finally { await global.close() }
  })
})
