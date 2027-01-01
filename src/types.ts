/**
 * Public config types: the single explicit type surface of the plugin.
 * config.ts keeps only the runtime Schema (Volatile wrappers make a direct
 * Schema<T> annotation unsatisfiable), so these explicit interfaces are the
 * single type source and lib/index.d.ts never degrades to any (S-05);
 * tests/config.test.ts pins the shape with expectTypeOf assertions.
 */

/** Global proxy: every outbound request of the Harness process. */
export interface GlobalProxyConfig {
  enabled: boolean
  /** Missing mode preserves legacy manual configuration. */
  mode?: "proxy" | "system"
  /** `http://host:port` or `https://host:port`, optionally with `user:password@`. */
  url: string
  /** Hosts reached directly while the global proxy is on; loopback is always direct. */
  noProxy: readonly string[]
}

/** One model exception within a provider, overriding the provider route for that model only. */
export interface ModelProxyConfig {
  enabled: boolean
  /** `proxy` follows the provider/global route; `direct` bypasses every proxy; `system` uses the detected system proxy. */
  mode: "proxy" | "direct" | "system"
  /** Legacy field retained by the Schema for compatibility; currently unused. */
  url: string
}

/** One LLM provider route, overriding the global one for its model requests. */
export interface ProviderProxyConfig {
  enabled: boolean
  /** `proxy` follows the global route; `direct` bypasses every proxy; `system` uses the detected system proxy. */
  mode: "proxy" | "direct" | "system"
  /** Legacy field retained by the Schema for compatibility; currently unused. */
  url: string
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
