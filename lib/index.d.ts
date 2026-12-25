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
import Schema from "@deepseek-ai/schemastery";
/** Global proxy: every outbound request of the Harness process. */
interface GlobalProxyConfig {
  enabled: boolean;
  /** Missing mode preserves legacy manual configuration. */
  mode?: 'proxy' | 'system';
  /** `http://host:port` or `https://host:port`, optionally with `user:password@`. */
  url: string;
  /** Hosts reached directly while the global proxy is on; loopback is always direct. */
  noProxy: readonly string[];
}
/** One model's own route within a provider, overriding the provider route for that model only. */
interface ModelProxyConfig {
  enabled: boolean;
  /** `proxy` sends the model through `url`; `direct` bypasses every proxy. */
  mode: 'proxy' | 'direct' | 'system';
  url: string;
}
/** One LLM provider's own route, overriding the global one for its model requests. */
interface ProviderProxyConfig {
  enabled: boolean;
  /** `proxy` sends the provider through `url`; `direct` bypasses every proxy. */
  mode: 'proxy' | 'direct' | 'system';
  url: string;
  /** Per-model exceptions, keyed by exact model id. */
  models?: Record<string, ModelProxyConfig>;
}
interface ProxySettings {
  global: GlobalProxyConfig;
  providers: Record<string, ProviderProxyConfig>;
}
declare const GlobalProxyConfig: Schema<Schemastery.ObjectS<NoInfer<{
  enabled: Schema<boolean, boolean, "defined">;
  mode: Schema<"proxy" | "system", "proxy" | "system", "defined">;
  url: Schema<string, string, "defined">;
  noProxy: Schema<string[], string[], "defined">;
}>>, Schemastery.ObjectT<NoInfer<{
  enabled: Schema<boolean, boolean, "defined">;
  mode: Schema<"proxy" | "system", "proxy" | "system", "defined">;
  url: Schema<string, string, "defined">;
  noProxy: Schema<string[], string[], "defined">;
}>>, "plain">;
declare const ModelProxyConfig: Schema<Schemastery.ObjectS<NoInfer<{
  enabled: Schema<boolean, boolean, "defined">;
  mode: Schema<"direct" | "proxy" | "system", "direct" | "proxy" | "system", "defined">;
  url: Schema<string, string, "defined">;
}>>, Schemastery.ObjectT<NoInfer<{
  enabled: Schema<boolean, boolean, "defined">;
  mode: Schema<"direct" | "proxy" | "system", "direct" | "proxy" | "system", "defined">;
  url: Schema<string, string, "defined">;
}>>, "plain">;
declare const ProviderProxyConfig: any;
export declare const Config: any;
/** The parsed plugin config: two live references. */
export type Config = ReturnType<typeof Config>;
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
export declare function apply(context: Context, config: Config): void;
export type { GlobalProxyConfig, ModelProxyConfig, ProviderProxyConfig, ProxySettings };