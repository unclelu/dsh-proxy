/**
 * Public config types: the single explicit type surface of the plugin.
 * config.ts keeps only the runtime Schema (Volatile wrappers make a direct
 * Schema<T> annotation unsatisfiable), so these explicit interfaces are the
 * single type source and lib/index.d.ts never degrades to any (S-05);
 * tests/config.test.ts pins the shape with expectTypeOf assertions.
 * Mode vocabulary (design D6/G5): canonical values are follow-global,
 * global-url, direct and system; `proxy` and the `enabled`/`url` fields on
 * provider/model entries are deprecated one-release migration bridges read
 * by semantics.normalizeLegacyProvider. Field descriptions in config.ts are
 * the documentation source (docs/config-reference.md is generated from them).
 */

/** Global proxy: every outbound request of the Harness process. */
export interface GlobalProxyConfig {
  enabled: boolean
  /** Missing mode preserves legacy manual configuration; `proxy` is the deprecated alias of `global-url`. */
  mode?: "global-url" | "system" | "proxy"
  /** `http://host:port` or `https://host:port`, optionally with `user:password@`. */
  url: string
  /** Hosts reached directly while the global proxy is on; loopback is always direct. */
  noProxy: readonly string[]
}

/** One model exception within a provider, overriding the provider route for that model only. */
export interface ModelProxyConfig {
  /** @deprecated Legacy; `false` meant follow-global. Use `mode: "follow-global"`. */
  enabled?: boolean
  /** `follow-global` defers to the provider layer; `global-url` uses the manual global URL; `direct` bypasses every proxy; `system` uses the detected system proxy. `proxy` is the deprecated alias of `global-url`. */
  mode: "follow-global" | "global-url" | "direct" | "system" | "proxy"
  /** @deprecated Legacy field, deleted from the Schema; unused (the global URL is the only manual URL). */
  url?: string
}

/** One LLM provider route, overriding the global one for its model requests. */
export interface ProviderProxyConfig {
  /** @deprecated Legacy; `false` meant follow-global. Use `mode: "follow-global"`. */
  enabled?: boolean
  /** `follow-global` rides the global state; `global-url` uses the manual global URL; `direct` bypasses every proxy; `system` uses the detected system proxy. `proxy` is the deprecated alias of `global-url`. */
  mode: "follow-global" | "global-url" | "direct" | "system" | "proxy"
  /** @deprecated Legacy field, deleted from the Schema; unused (the global URL is the only manual URL). */
  url?: string
  /** Per-model exceptions, keyed by exact model id. */
  models?: Record<string, ModelProxyConfig>
}

/** Plain parsed plugin config values. */
export interface Config {
  global: GlobalProxyConfig
  providers: Record<string, ProviderProxyConfig>
}

/** Alias kept identical to Config for readability at call sites. */
export type ProxySettings = Config

// Design-section aliases (same shapes, short names).
export type GlobalConfig = GlobalProxyConfig
export type ProviderConfig = ProviderProxyConfig
export type ModelException = ModelProxyConfig
