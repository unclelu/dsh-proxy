/**
 * @copylee/dsh-proxy — proxy settings for DeepSeek Harness.
 *
 * - `global`: one HTTP(S) proxy for every outbound request of the Harness
 *   (model calls, web search / fetch, HTTP MCP, spawned tools).
 * - `providers.<id>`: a proxy (or forced direct connection) for one LLM
 *   provider's model requests, overriding the global route for that provider.
 *
 * Both sections are volatile config, edited from the Settings page this
 * package ships (or `cordis.patch.yml`); changes apply to the next request.
 *
 * ```yaml
 * - id: dsh-proxy
 *   name: '@copylee/dsh-proxy'
 *   config:
 *     global:
 *       enabled: true
 *       url: http://127.0.0.1:7890
 *     providers:
 *       anthropic: { mode: proxy, url: http://127.0.0.1:7890 }
 *       deepseek: { mode: direct }
 * ```
 *
 * @module @copylee/dsh-proxy
 */
import { Context } from "@deepseek-ai/cordis";
import "@deepseek-ai/schemastery";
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
interface GlobalProxyConfig {
  enabled: boolean;
  /** Missing mode preserves legacy manual configuration; `proxy` is the deprecated alias of `global-url`. */
  mode?: "global-url" | "system" | "proxy";
  /** `http://host:port` or `https://host:port`, optionally with `user:password@`. */
  url: string;
  /** Hosts reached directly while the global proxy is on; loopback is always direct. */
  noProxy: readonly string[];
}
/** One model exception within a provider, overriding the provider route for that model only. */
interface ModelProxyConfig {
  /** @deprecated Legacy; `false` meant follow-global. Use `mode: "follow-global"`. */
  enabled?: boolean;
  /** `follow-global` defers to the provider layer; `global-url` uses the manual global URL; `direct` bypasses every proxy; `system` uses the detected system proxy. `proxy` is the deprecated alias of `global-url`. */
  mode: "follow-global" | "global-url" | "direct" | "system" | "proxy";
  /** @deprecated Legacy field, deleted from the Schema; unused (the global URL is the only manual URL). */
  url?: string;
}
/** One LLM provider route, overriding the global one for its model requests. */
interface ProviderProxyConfig {
  /** @deprecated Legacy; `false` meant follow-global. Use `mode: "follow-global"`. */
  enabled?: boolean;
  /** `follow-global` rides the global state; `global-url` uses the manual global URL; `direct` bypasses every proxy; `system` uses the detected system proxy. `proxy` is the deprecated alias of `global-url`. */
  mode: "follow-global" | "global-url" | "direct" | "system" | "proxy";
  /** @deprecated Legacy field, deleted from the Schema; unused (the global URL is the only manual URL). */
  url?: string;
  /** Per-model exceptions, keyed by exact model id. */
  models?: Record<string, ModelProxyConfig>;
}
/** Plain parsed plugin config values. */
interface Config$1 {
  global: GlobalProxyConfig;
  providers: Record<string, ProviderProxyConfig>;
}
/** Alias kept identical to Config for readability at call sites. */
type ProxySettings = Config$1;
type GlobalConfig = GlobalProxyConfig;
type ProviderConfig = ProviderProxyConfig;
type ModelException = ModelProxyConfig;
export declare const Config: any;
/** Public plain config values; the interface lives in types.ts and merges with the Schema const above. */
export type Config = Config$1;
/** Internal live (volatile-wrapped) parsed config used by the plugin body. */
type LiveConfig = ReturnType<typeof Config>;
/** Proxy URL validation and credential-safe display. */
/** Why a proxy URL was refused, phrased for the user. */
export declare class ProxyUrlError extends Error {
  name: string;
}
/**
 * Parse a proxy URL the user typed.
 *
 * Only `http:` and `https:` forward proxies are accepted: the Harness transport
 * (undici's ProxyAgent, like the launcher's own env-var policy) speaks CONNECT
 * over HTTP. A bare `127.0.0.1:7890` is read as `http://127.0.0.1:7890`.
 *
 * @param raw - the configured value.
 * @returns the normalized URL.
 * @throws ProxyUrlError when the value cannot be used; the message never contains credentials.
 */
export declare function parseProxyUrl(raw: string): URL;
/**
 * Render a proxy URL for logs and errors with any credentials masked.
 * @param url - a parsed proxy URL.
 * @returns `scheme://***@host:port` or `scheme://host:port`.
 */
export declare function redactProxyUrl(url: URL): string;
export declare const name = "@copylee/dsh-proxy";
/**
 * How long a replaced provider route stays open. A stream that started on it
 * may still issue requests (a retry, a follow-up call) under its old scope.
 */
export declare const RETIRED_ROUTE_GRACE_MS: number;
export declare function apply(context: Context, config: LiveConfig): void;
export type { GlobalConfig, GlobalProxyConfig, ModelException, ModelProxyConfig, ProviderConfig, ProviderProxyConfig, ProxySettings };