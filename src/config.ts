/**
 * Plugin configuration Schema: the runtime validation half and the
 * single source for the generated reference (docs/config-reference.md,
 * design G5). Canonical modes are follow-global / global-url / direct /
 * system; the legacy `proxy` enum value and the `enabled` fields stay
 * one release as a migration bridge (semantics.normalizeLegacyProvider
 * reads them) and are marked 已废弃 in their descriptions. Provider and
 * model `url` fields are deleted from the Schema: the global URL is the
 * only manual URL. Both sections are volatile: a Settings edit fires
 * `loader/volatile-update` instead of remounting. The public type
 * surface lives in types.ts.
 */
import Schema from "@deepseek-ai/schemastery"
import type { Config as ConfigValues } from "./types.ts"
export const GlobalProxyConfig = Schema.object({
  enabled: Schema.boolean().default(false).description("启用全局代理"),
  mode: Schema.union(["global-url", "system", "proxy"] as const).default("global-url").description("global-url：手动代理（使用下方 url 地址）；system：自动检测系统代理；proxy：旧手动模式值，已废弃"),
  url: Schema.string().default("").description("全局代理地址，例如 http://127.0.0.1:7890"),
  noProxy: Schema.array(String).default([]).description("不走代理的主机名（本机回环地址始终直连）"),
})

export const ModelProxyConfig = Schema.object({
  enabled: Schema.boolean().default(true).description("启用此模型的单独代理设置；改用 mode 选择 follow-global，enabled 字段已废弃"),
  mode: Schema.union(["follow-global", "global-url", "direct", "system", "proxy"] as const).default("global-url").description("follow-global：跟随提供商层策略；global-url：使用全局手动代理地址；direct：强制直连；system：使用系统代理；proxy：旧值表示 global-url，已废弃"),
})

export const ProviderProxyConfig = Schema.object({
  enabled: Schema.boolean().default(true).description("启用此提供商的单独代理设置；改用 mode 选择 follow-global，enabled 字段已废弃"),
  mode: Schema.union(["follow-global", "global-url", "direct", "system", "proxy"] as const).default("global-url").description("follow-global：跟随全局策略；global-url：使用全局手动代理地址（全局关闭时按直连）；direct：强制直连；system：使用系统代理；proxy：旧值表示 global-url，已废弃"),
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
