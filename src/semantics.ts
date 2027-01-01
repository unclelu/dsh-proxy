/**
 * Shared proxy semantics: the single definition of what every config
 * combination means (design G3 truth table). Pure functions only — the
 * server routes, the client validate and the settings hints all call
 * this module, so the three surfaces cannot drift apart (BUG-12).
 *
 * Vocabulary: legacy entry modes (`proxy`/`direct`/`system` + `enabled`)
 * normalize to four modes — `follow-global` (ride the global state),
 * `global-url` (the manual global URL; hint-only when it cannot apply),
 * `direct`, and `system` (the detected system proxy). A per-model
 * exception, when present, is resolved by its own mode column and fully
 * overrides the provider mode.
 */
import type { GlobalProxyConfig } from "./types.ts"
import { parseProxyUrl } from "./proxy-url.ts"

export type EntryMode = "follow-global" | "global-url" | "direct" | "system"

/** The six global states of the truth table. */
export type GlobalState =
  | { kind: "off" }
  | { kind: "system-unavailable" }
  | { kind: "system"; url: string }
  | { kind: "manual"; url: string }
  | { kind: "manual-invalid"; reason: string }
  | { kind: "host-missing" }

export type GlobalWant =
  | { kind: "off" }
  | { kind: "install"; url: string; noProxy: readonly string[] }
  | { kind: "host-missing" }
  | { kind: "system-unavailable" }
  | { kind: "manual-invalid"; reason: string }

export interface DesiredGlobalState {
  /** Stable identity of the want; equal keys mean no transition work. */
  key: string
  state: GlobalState
  want: GlobalWant
}

export interface EntryRoute {
  kind: "direct" | "proxy"
  url?: string
  /** Non-blocking explanation for a direct fallback (hint only). */
  hint?: string
}

export interface NormalizedEntry { mode: EntryMode; url?: string }

export interface NormalizedProvider extends NormalizedEntry {
  models?: Record<string, NormalizedEntry>
}

export interface SystemInfoLike { url: string }

function cleanHosts(hosts: readonly string[]): string[] {
  return hosts.map(host => host.trim()).filter(Boolean)
}

/**
 * Derive the desired global state from one snapshot. Pure: the caller
 * supplies the (possibly cached) system detection and host availability.
 */
export function computeDesiredGlobalState(
  global: GlobalProxyConfig,
  systemInfo: SystemInfoLike | null,
  hostAvailable: boolean,
): DesiredGlobalState {
  const noProxy = cleanHosts(global.noProxy ?? [])
  let state: GlobalState
  if (!hostAvailable) {
    state = { kind: "host-missing" }
  } else if (!global.enabled) {
    state = { kind: "off" }
  } else if (global.mode === "system") {
    state = systemInfo === null
      ? { kind: "system-unavailable" }
      : { kind: "system", url: systemInfo.url }
  } else {
    const url = global.url.trim()
    if (url === "") {
      state = { kind: "manual-invalid", reason: "全局代理地址为空" }
    } else {
      try {
        state = { kind: "manual", url: parseProxyUrl(url).href.replace(/\/$/, "") }
      } catch (error) {
        state = { kind: "manual-invalid", reason: (error as Error).message }
      }
    }
  }
  const want: GlobalWant =
    state.kind === "manual" ? { kind: "install", url: state.url, noProxy }
    : state.kind === "system" ? { kind: "install", url: state.url, noProxy }
    : state.kind === "manual-invalid" ? { kind: "manual-invalid", reason: state.reason }
    : state.kind === "host-missing" ? { kind: "host-missing" }
    : state.kind === "system-unavailable" ? { kind: "system-unavailable" }
    : { kind: "off" }
  const key = JSON.stringify([state, want.kind === "install" ? want.noProxy : []])
  return { key, state, want }
}

/**
 * Resolve one entry mode against the global state — one cell of the
 * truth table. `system` entries use the detected proxy in every state
 * except host-missing, where everything is direct.
 */
export function resolveEntryRoute(
  mode: EntryMode,
  state: GlobalState,
  systemInfo: SystemInfoLike | null,
): EntryRoute {
  switch (mode) {
    case "direct":
      return { kind: "direct" }
    case "system":
      if (state.kind === "host-missing" || systemInfo === null) return { kind: "direct" }
      return { kind: "proxy", url: systemInfo.url }
    case "follow-global":
      if (state.kind === "manual" || state.kind === "system") return { kind: "proxy", url: state.url }
      return { kind: "direct" }
    case "global-url":
      if (state.kind === "manual") return { kind: "proxy", url: state.url }
      if (state.kind === "off") return { kind: "direct", hint: "全局手动代理未开启" }
      if (state.kind === "system" || state.kind === "system-unavailable") return { kind: "direct", hint: "需手动模式" }
      if (state.kind === "manual-invalid") return { kind: "direct", hint: state.reason }
      return { kind: "direct" }
  }
}

/**
 * How the global manual URL participates in validation display: only a
 * valid manual URL is "effective"; an invalid one is a hint that never
 * blocks saving; every other state is silent on the URL field.
 */
export function validateParticipation(state: GlobalState): "effective" | "hint" | "silent" {
  if (state.kind === "manual") return "effective"
  if (state.kind === "manual-invalid") return "hint"
  return "silent"
}

function normalizeMode(raw: unknown, enabled: unknown): EntryMode {
  if (enabled === false) return "follow-global"
  if (raw === "proxy" || raw === "global-url") return "global-url"
  if (raw === "direct" || raw === "system" || raw === "follow-global") return raw
  return "follow-global"
}

function asRecord(raw: unknown): Record<string, unknown> {
  return raw !== null && typeof raw === "object" ? raw as Record<string, unknown> : {}
}

/**
 * Normalize one legacy provider entry (and its model exceptions) into
 * the semantics vocabulary. Disabled model exceptions drop out so the
 * provider mode applies, matching the legacy route builder.
 */
export function normalizeLegacyProvider(raw: unknown): NormalizedProvider {
  const entry = asRecord(raw)
  const result: NormalizedProvider = { mode: normalizeMode(entry.mode, entry.enabled) }
  if (typeof entry.url === "string" && entry.url !== "") result.url = entry.url
  const models = asRecord(entry.models)
  const normalizedModels: Record<string, NormalizedEntry> = {}
  for (const [modelId, modelRaw] of Object.entries(models)) {
    const model = asRecord(modelRaw)
    if (model.enabled === false) continue
    const normalized: NormalizedEntry = { mode: normalizeMode(model.mode, true) }
    if (typeof model.url === "string" && model.url !== "") normalized.url = model.url
    normalizedModels[modelId] = normalized
  }
  if (Object.keys(normalizedModels).length > 0) result.models = normalizedModels
  return result
}

/** Whether any normalized entry (or the global section) needs detection. */
export function needsSystemDetection(
  providers: Readonly<Record<string, NormalizedProvider>>,
  global: GlobalProxyConfig,
): boolean {
  if (global.enabled && global.mode === "system") return true
  return Object.values(providers).some(entry =>
    entry.mode === "system"
    || Object.values(entry.models ?? {}).some(model => model.mode === "system"))
}
