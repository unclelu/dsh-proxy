/**
 * Plugin configuration. Both sections are volatile: a Settings edit updates
 * the running references and fires `loader/volatile-update` instead of
 * remounting the plugin, so a changed proxy applies to the next request.
 */
import Schema from '@deepseek-ai/schemastery'

/** Global proxy: every outbound request of the Harness process. */
export interface GlobalProxyConfig {
  enabled: boolean
  /** Missing mode preserves legacy manual configuration. */
  mode?: 'proxy' | 'system'
  /** `http://host:port` or `https://host:port`, optionally with `user:password@`. */
  url: string
  /** Hosts reached directly while the global proxy is on; loopback is always direct. */
  noProxy: readonly string[]
}

/** One model's own route within a provider, overriding the provider route for that model only. */
export interface ModelProxyConfig {
  enabled: boolean
  /** `proxy` sends the model through `url`; `direct` bypasses every proxy. */
  mode: 'proxy' | 'direct' | 'system'
  url: string
}

/** One LLM provider's own route, overriding the global one for its model requests. */
export interface ProviderProxyConfig {
  enabled: boolean
  /** `proxy` sends the provider through `url`; `direct` bypasses every proxy. */
  mode: 'proxy' | 'direct' | 'system'
  url: string
  /** Per-model exceptions, keyed by exact model id. */
  models?: Record<string, ModelProxyConfig>
}

export interface ProxySettings {
  global: GlobalProxyConfig
  providers: Record<string, ProviderProxyConfig>
}

export const GlobalProxyConfig = Schema.object({
  enabled: Schema.boolean().default(false).description('启用全局代理'),
  mode: Schema.union(['proxy', 'system'] as const).default('proxy').description('proxy：手动代理；system：自动检测系统代理'),
  url: Schema.string().default('').description('全局代理地址，例如 http://127.0.0.1:7890'),
  noProxy: Schema.array(String).default([]).description('不走代理的主机名（本机回环地址始终直连）'),
})

export const ModelProxyConfig = Schema.object({
  enabled: Schema.boolean().default(true).description('启用此模型的单独代理设置'),
  mode: Schema.union(['proxy', 'direct', 'system'] as const).default('proxy').description('proxy：走下方地址；direct：强制直连'),
  url: Schema.string().default('').description('此模型使用的代理地址，例如 http://127.0.0.1:7890'),
})

export const ProviderProxyConfig = Schema.object({
  enabled: Schema.boolean().default(true).description('启用此提供商的单独代理设置'),
  mode: Schema.union(['proxy', 'direct', 'system'] as const).default('proxy').description('proxy：走下方地址；direct：强制直连'),
  url: Schema.string().default('').description('此提供商使用的代理地址，例如 http://127.0.0.1:7890'),
  models: Schema.dict(ModelProxyConfig).default({}).description('按模型 id 单独配置代理（精确匹配，区分大小写）'),
})

export const Config = Schema.object({
  global: GlobalProxyConfig.volatile(),
  providers: Schema.dict(ProviderProxyConfig).default({}).description('按 LLM 提供商 id 单独配置代理').volatile(),
})

/** The parsed plugin config: two live references. */
export type Config = ReturnType<typeof Config>
