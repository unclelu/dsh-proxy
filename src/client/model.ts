/**
 * The Settings page's form model: converting between the plugin's stored
 * section and what the form edits, validating it, and joining the provider
 * directory. Pure, so it is unit-tested without a browser.
 */
import type { ModelProxyConfig, ProviderProxyConfig, ProxySettings } from '../types.ts'
import { computeDesiredGlobalState, resolveEntryRoute, validateParticipation } from '../semantics.ts'

export type ProviderChoice = 'global' | 'proxy' | 'direct' | 'system'

export interface ProviderDraft {
  choice: ProviderChoice
  url: string
  /** Per-model exceptions; a model entry is itself a draft (its own `models` stays empty). */
  models: Record<string, ProviderDraft>
}

/** One entry of a provider's model catalog, as forwarded by the local bridge. */
export interface ModelCatalogEntry {
  id: string
  name: string
}

export interface Draft {
  global: { enabled: boolean; mode?: 'proxy' | 'system'; url: string; noProxyText: string }
  providers: Record<string, ProviderDraft>
}

export interface ProviderRow {
  id: string
  name: string
}

function draftEntry(raw: Record<string, any>): ProviderDraft {
  const url = typeof raw.url === 'string' ? raw.url : ''
  const enabled = raw.enabled !== false
  // Canonical follow-global and legacy enabled:false both read as "follow global";
  // canonical global-url and legacy proxy both read as the internal proxy choice.
  const choice: ProviderChoice = !enabled || raw.mode === 'follow-global' ? 'global'
    : raw.mode === 'direct' ? 'direct'
    : raw.mode === 'system' ? 'system'
    : (raw.mode === 'proxy' || raw.mode === 'global-url') ? 'proxy'
    : 'global'
  const models: Record<string, ProviderDraft> = {}
  if (isObject(raw.models)) {
    for (const [modelId, modelRaw] of Object.entries(raw.models)) {
      if (!isObject(modelRaw)) continue
      const modelDraft = draftEntry(modelRaw)
      modelDraft.models = {}
      models[modelId] = modelDraft
    }
  }
  return { choice, url, models }
}

/** Read a stored (possibly partial or foreign) section into the form. */
export function draftFrom(value: unknown): Draft {
  const section = isObject(value) ? value : {}
  const global = isObject(section.global) ? section.global : {}
  const providers = isObject(section.providers) ? section.providers : {}
  const draft: Draft = {
    global: {
      enabled: global.enabled === true,
      ...(global.mode === 'system' ? { mode: 'system' as const } : {}),
      url: typeof global.url === 'string' ? global.url : '',
      noProxyText: Array.isArray(global.noProxy) ? global.noProxy.filter(item => typeof item === 'string').join('\n') : '',
    },
    providers: {},
  }
  for (const [id, raw] of Object.entries(providers)) {
    if (!isObject(raw)) continue
    draft.providers[id] = draftEntry(raw)
  }
  return draft
}

/** Internal draft choice → stored canonical mode (design G5/D6). */
function canonicalMode(choice: ProviderChoice): 'global-url' | 'direct' | 'system' {
  return choice === 'direct' ? 'direct' : choice === 'system' ? 'system' : 'global-url'
}

function modelsFrom(models: Record<string, ProviderDraft>): Record<string, ModelProxyConfig> | undefined {
  const out: Record<string, ModelProxyConfig> = {}
  for (const [modelId, entry] of Object.entries(models)) {
    if (entry.choice === 'global') continue
    // Saving writes canonical values only: no enabled/url keys, no legacy proxy mode.
    out[modelId] = { mode: canonicalMode(entry.choice) }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** Build the section to store, canonical values only (design G5/D6). A follow-global entry typed with a URL is kept explicit so the provider's presence (and its model exceptions) is not lost; the URL itself is no longer stored. */
export function settingsFrom(draft: Draft): ProxySettings {
  const providers: Record<string, ProviderProxyConfig> = {}
  for (const [id, entry] of Object.entries(draft.providers)) {
    const url = entry.url.trim()
    const models = modelsFrom(entry.models ?? {})
    if (entry.choice === 'global') {
      if (url !== '' || models !== undefined) providers[id] = { mode: 'follow-global', ...(models === undefined ? {} : { models }) }
    } else {
      providers[id] = { mode: canonicalMode(entry.choice), ...(models === undefined ? {} : { models }) }
    }
  }
  return {
    global: {
      enabled: draft.global.enabled,
      ...(draft.global.mode === 'system' ? { mode: 'system' as const } : {}),
      url: draft.global.url.trim(),
      noProxy: splitHosts(draft.global.noProxyText),
    },
    providers,
  }
}

/** Split a NO_PROXY text box on commas, whitespace and newlines. */
export function splitHosts(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map(item => item.trim()).filter(Boolean))]
}

/**
 * Validate what would be applied.
 * @returns field key → message; empty when savable. Proxy URL problems
 * are hints now, never save errors (BUG-12 single source in semantics):
 * the truth table routes such entries direct instead of blocking.
 */
export function validate(draft: Draft): Record<string, string> {
  void draft
  return {}
}

/**
 * Non-blocking hint for the global URL field, from the same semantics
 * the server routes with: only an invalid manual URL produces a hint.
 */
export function globalHint(draft: Draft): string | undefined {
  const desired = computeDesiredGlobalState(
    { enabled: draft.global.enabled, mode: draft.global.mode, url: draft.global.url, noProxy: splitHosts(draft.global.noProxyText) },
    null,
    true,
  )
  if (desired.state.kind === "manual-invalid") return desired.state.reason
  if (validateParticipation(desired.state) === "effective") return undefined
  // Off / system-mode global states silently direct-fallback `proxy`
  // choices (truth table): hint when such an entry participates.
  if (!hasProxyChoice(draft.providers)) return undefined
  return resolveEntryRoute('global-url', desired.state, null).hint
}

function hasProxyChoice(providers: Draft['providers']): boolean {
  for (const entry of Object.values(providers)) {
    if (entry.choice === 'proxy') return true
    if (hasProxyChoice(entry.models)) return true
  }
  return false
}

/**
 * The providers the page lists: the ones currently registered (configured on
 * the Models page) and any id the section already names. Catalog providers
 * that are only declared are offered as suggestions instead, so the list does
 * not fill with every provider the installed catalog knows.
 */
export function providerRows(
  registered: readonly { id: string; name?: string }[],
  declared: readonly { provider: string; displayName?: string }[],
  configured: readonly string[],
): { rows: ProviderRow[]; suggestions: ProviderRow[] } {
  const names = new Map<string, string>()
  for (const item of declared) names.set(item.provider, item.displayName ?? item.provider)
  const rows = new Map<string, ProviderRow>()
  for (const item of registered) rows.set(item.id, { id: item.id, name: names.get(item.id) ?? item.name ?? item.id })
  for (const id of configured) if (!rows.has(id)) rows.set(id, { id, name: names.get(id) ?? id })
  const suggestions = [...names].filter(([id]) => !rows.has(id)).map(([id, name]) => ({ id, name }))
  return { rows: [...rows.values()], suggestions }
}

/**
 * A provider id a user may type (design G5/BUG-10): after trimming,
 * 1-64 chars, letters/digits/._- with no whitespace or control
 * characters; case is allowed (route matching stays exact).
 */
export function isProviderId(text: string): boolean {
  const id = text.trim()
  return id.length >= 1 && id.length <= 64 && /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(id)
}

function isObject(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
