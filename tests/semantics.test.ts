/**
 * G3 semantics truth table (design spec, the single definition):
 * six global states x four entry modes, plus validate participation,
 * desired-state computation and legacy normalization. Every cell here
 * is copied from the design table; hints never block saving (BUG-12).
 */
import { describe, expect, it } from "vitest"
import {
  computeDesiredGlobalState,
  normalizeLegacyProvider,
  resolveEntryRoute,
  validateParticipation,
  type EntryMode,
  type GlobalState,
} from "../src/semantics.ts"

const SYS_URL = "http://sys-proxy:8080"
const MAN_URL = "http://man-proxy:7890"
const systemInfo = { url: SYS_URL, source: "test" }

const states: Record<string, { state: GlobalState; info: typeof systemInfo | null }> = {
  off: { state: { kind: "off" }, info: systemInfo },
  "system-unavailable": { state: { kind: "system-unavailable" }, info: null },
  "system-detected": { state: { kind: "system", url: SYS_URL }, info: systemInfo },
  "manual-valid": { state: { kind: "manual", url: MAN_URL }, info: systemInfo },
  "manual-invalid": { state: { kind: "manual-invalid", reason: "SOCKS not supported" }, info: systemInfo },
  "host-missing": { state: { kind: "host-missing" }, info: systemInfo },
}

/** Expected cell: [kind, url?, hint?] — hint `true` means a non-empty hint. */
const table: Record<string, Partial<Record<EntryMode, [string, string?, boolean?]>>> = {
  off: {
    "follow-global": ["direct"],
    "global-url": ["direct", undefined, true],
    direct: ["direct"],
    system: ["proxy", SYS_URL],
  },
  "system-unavailable": {
    "follow-global": ["direct"],
    "global-url": ["direct", undefined, true],
    direct: ["direct"],
    system: ["direct"],
  },
  "system-detected": {
    "follow-global": ["proxy", SYS_URL],
    "global-url": ["direct", undefined, true],
    direct: ["direct"],
    system: ["proxy", SYS_URL],
  },
  "manual-valid": {
    "follow-global": ["proxy", MAN_URL],
    "global-url": ["proxy", MAN_URL],
    direct: ["direct"],
    system: ["proxy", SYS_URL],
  },
  "manual-invalid": {
    "follow-global": ["direct"],
    "global-url": ["direct", undefined, true],
    direct: ["direct"],
    system: ["proxy", SYS_URL],
  },
  "host-missing": {
    "follow-global": ["direct"],
    "global-url": ["direct"],
    direct: ["direct"],
    system: ["direct"],
  },
}

describe("resolveEntryRoute truth table", () => {
  for (const [stateName, { state, info }] of Object.entries(states)) {
    for (const mode of ["follow-global", "global-url", "direct", "system"] as EntryMode[]) {
      it(`${stateName} x ${mode}`, () => {
        const [kind, url, hint] = table[stateName]![mode]!
        const route = resolveEntryRoute(mode, state, info)
        expect(route.kind).toBe(kind)
        if (kind === "proxy") expect((route as { url: string }).url).toBe(url)
        if (hint) expect(route.hint).toBeTruthy()
        else expect(route.hint).toBeUndefined()
      })
    }
  }
})

describe("validateParticipation", () => {
  it("manual-valid is effective, manual-invalid is a hint, everything else silent", () => {
    expect(validateParticipation({ kind: "manual", url: MAN_URL })).toBe("effective")
    expect(validateParticipation({ kind: "manual-invalid", reason: "x" })).toBe("hint")
    expect(validateParticipation({ kind: "off" })).toBe("silent")
    expect(validateParticipation({ kind: "system", url: SYS_URL })).toBe("silent")
    expect(validateParticipation({ kind: "system-unavailable" })).toBe("silent")
    expect(validateParticipation({ kind: "host-missing" })).toBe("silent")
  })
})

describe("computeDesiredGlobalState", () => {
  const manual = { enabled: true, url: MAN_URL, noProxy: ["a.com"] }
  it("disabled is off regardless of url", () => {
    expect(computeDesiredGlobalState({ enabled: false, url: MAN_URL, noProxy: [] }, null, true).state).toEqual({ kind: "off" })
  })
  it("valid manual url (legacy mode missing) installs with cleaned noProxy", () => {
    const desired = computeDesiredGlobalState(manual, null, true)
    expect(desired.state).toEqual({ kind: "manual", url: MAN_URL })
    expect(desired.want).toEqual({ kind: "install", url: MAN_URL, noProxy: ["a.com"] })
  })
  it("unparsable or blank manual url is manual-invalid", () => {
    expect(computeDesiredGlobalState({ enabled: true, url: "socks5://127.0.0.1:1", noProxy: [] }, null, true).state.kind).toBe("manual-invalid")
    expect(computeDesiredGlobalState({ enabled: true, url: "  ", noProxy: [] }, null, true).state.kind).toBe("manual-invalid")
  })
  it("system mode follows detection", () => {
    const cfg = { enabled: true, mode: "system" as const, url: "", noProxy: [] }
    expect(computeDesiredGlobalState(cfg, systemInfo, true).state).toEqual({ kind: "system", url: SYS_URL })
    expect(computeDesiredGlobalState(cfg, null, true).state).toEqual({ kind: "system-unavailable" })
  })
  it("host missing overrides everything", () => {
    expect(computeDesiredGlobalState(manual, systemInfo, false).state).toEqual({ kind: "host-missing" })
  })
  it("key is stable for equal inputs and differs on url/noProxy change", () => {
    const a = computeDesiredGlobalState(manual, null, true).key
    const b = computeDesiredGlobalState({ ...manual, noProxy: [...manual.noProxy] }, null, true).key
    const c = computeDesiredGlobalState({ ...manual, noProxy: ["b.com"] }, null, true).key
    expect(a).toBe(b)
    expect(a).not.toBe(c)
  })
})

describe("normalizeLegacyProvider", () => {
  it("legacy proxy mode becomes global-url", () => {
    expect(normalizeLegacyProvider({ enabled: true, mode: "proxy", url: "http://own:1" })).toMatchObject({ mode: "global-url" })
  })
  it("disabled legacy entry becomes follow-global", () => {
    expect(normalizeLegacyProvider({ enabled: false, mode: "direct", url: "" }).mode).toBe("follow-global")
  })
  it("direct and system pass through; garbage follows global", () => {
    expect(normalizeLegacyProvider({ enabled: true, mode: "direct" }).mode).toBe("direct")
    expect(normalizeLegacyProvider({ enabled: true, mode: "system" }).mode).toBe("system")
    expect(normalizeLegacyProvider(null).mode).toBe("follow-global")
    expect(normalizeLegacyProvider({ enabled: true }).mode).toBe("follow-global")
  })
  it("model exceptions normalize the same way; disabled exceptions drop out", () => {
    const normalized = normalizeLegacyProvider({
      enabled: true, mode: "direct", url: "",
      models: {
        m1: { enabled: true, mode: "proxy", url: "" },
        m2: { enabled: false, mode: "direct", url: "" },
      },
    })
    expect(normalized.models?.m1?.mode).toBe("global-url")
    expect(normalized.models?.m2).toBeUndefined()
  })
})
