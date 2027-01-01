/**
 * Plugin configuration Schema: the runtime validation half only.
 * The public type surface lives in types.ts; both sections are volatile:
 * a Settings edit fires `loader/volatile-update` instead of remounting.
 */
import Schema from "@deepseek-ai/schemastery"
import type { Config as ConfigValues } from "./types.ts"
export const GlobalProxyConfig = Schema.object({
  enabled: Schema.boolean().default(false).description("启用全局代理"),
  mode: Schema.union(["proxy", "system"] as const).default("proxy").description("proxy：手动代理；system：自动检测系统代理"),
  url: Schema.string().default("").description("全局代理地址，例如 http://127.0.0.1:7890"),
  noProxy: Schema.array(String).default([]).description("不走代理的主机名（本机回环地址始终直连）"),
})

export const ModelProxyConfig = Schema.object({
  enabled: Schema.boolean().default(true).description("启用此模型的单独代理设置"),
  mode: Schema.union(["proxy", "direct", "system"] as const).default("proxy").description("proxy：复用全局代理；direct：强制直连"),
  url: Schema.string().default("").description("代理模式下统一使用全局代理地址，此地址不再使用（保留兼容）"),
})

export const ProviderProxyConfig = Schema.object({
  enabled: Schema.boolean().default(true).description("启用此提供商的单独代理设置"),
  mode: Schema.union(["proxy", "direct", "system"] as const).default("proxy").description("proxy：复用全局代理；direct：强制直连"),
  url: Schema.string().default("").description("代理模式下统一使用全局代理地址，此地址不再使用（保留兼容）"),
  models: Schema.dict(ModelProxyConfig).default({}).description("按模型 id 单独配置代理（精确匹配，区分大小写）"),
})

export const Config = Schema.object({
  global: GlobalProxyConfig.volatile(),
  providers: Schema.dict(ProviderProxyConfig).default({}).description("按 LLM 提供商 id 单独配置代理").volatile(),
})

/** Public plain config values; the interface lives in types.ts and merges with the Schema const above. */
export type Config = ConfigValues

/** Internal live (volatile-wrapped) parsed config used by the plugin body. */
export type LiveConfig = ReturnType<typeof Config>
