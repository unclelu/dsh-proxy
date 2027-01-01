# 同一提供商内按模型单独设置代理 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在提供商级代理之上新增按模型 id 的例外路由（模型 > 提供商 > 全局 > 启动环境），并在设置页按已批准方案 B 提供展开区、模型目录下拉、手填例外与筛选。

**Architecture:** 配置层在 `providers.<id>` 下嵌套可选 `models` 字典；`createRouteTable` 同时建提供商路由（键为 provider id）与模型路由（键为 `provider + '\u0000' + modelId`），复用既有 owned/lazy dispatcher 共享机制；`llm/stream` 拦截先查复合键再回落提供商键；系统代理在建表前递归解析一层；模型目录经本插件新增同源端点以 `ctx.get('llm')` 方法调用转发 `listModels`。

**Tech Stack:** TypeScript（ESM）、Cordis/Schemastery、undici ProxyAgent、Vitest、React（`h()` createElement 风格）、tsdown 构建。

**Design:** `docs/superpowers/specs/2026-12-26-model-level-proxy-exceptions-design.md`（本计划所有裁决以该文为准，下述为实现要点复述）

## Global constraints（全程不得违反）

- 精确匹配、区分大小写；首版不做通配/前缀。
- 提供商级 `enabled: false` 不禁用模型例外；模型条目 `enabled === false` 视为无例外、回落提供商级。
- 模型级 `mode: proxy` 的 url 非法/为空：记 issue，该请求回落**提供商级**（不是全局）。
- `models` 不得单独加 `.volatile()`；热更新靠外层 `providers` 的 volatile。
- 系统代理解析触发谓词写死为：`(entry.enabled && entry.mode === 'system') || Object.values(entry.models ?? {}).some(m => m.enabled !== false && m.mode === 'system')`；映射必须新建 entry/models 对象，不得原地改 volatile 快照；轮询与客户端 `needsSystem` 同口径。
- 模型目录端点：`POST /api/dsh-proxy/provider-models`，`auth: 'required'`，复用 `isAllowedRequest`；访问 llm 必须 `ctx.get('llm')` + 方法调用（保留接收者），禁止 `ctx.llm?.`；端点不经提供商路由包裹。
- 端点错误（400/403/405/500）一律 `{ ok: false, error: { message } }`；`listModels` 抛错仍回 HTTP 200 的 `{ ok: true, value: { models: [], error } }`，error 脱敏（去 URL 凭据）并截断 256 字符；客户端先查 HTTP 状态码再解包。
- GUI：例外行选「跟随提供商」= 删除条目（不写 `enabled: false`）；目录懒加载、失败不缓存、打开页面不预拉；picker 的 `onChange` 不 trim（仅提交时 trim）；proxy 例外新增时预填提供商级 url，为空则不预填。
- 既有行为不回归：无 `models` 的旧配置行为不变；无 model 字段的 issue 日志格式不变（既有测试正则依赖它）。

---

### Task 1: 配置类型与 Schema（`src/config.ts`）

**Files:**
- Modify: `src/config.ts`
- Modify: `tests/config.test.ts`
- Test: `tests/config.test.ts`

- [ ] **Step 1: 先改测试（红）**

在 `tests/config.test.ts` 中更新第一例期望（Schema 会给每个提供商条目补 `models: {}`）：

```ts
    expect(config.providers.get()).toEqual({
      anthropic: { enabled: true, mode: 'proxy', url: 'http://127.0.0.1:7890', models: {} },
    })
```

并新增用例：

```ts
  it('fills nested model defaults and rejects a wrong model mode', () => {
    const config = Config({
      providers: {
        openai: {
          mode: 'proxy', url: 'http://127.0.0.1:7890',
          models: { 'gpt-5-mini': { mode: 'direct' }, 'gpt-4.1-mini': { mode: 'proxy', url: 'http://127.0.0.1:7891' } },
        },
      },
    })
    expect(config.providers.get()).toEqual({
      openai: {
        enabled: true, mode: 'proxy', url: 'http://127.0.0.1:7890',
        models: {
          'gpt-5-mini': { enabled: true, mode: 'direct', url: '' },
          'gpt-4.1-mini': { enabled: true, mode: 'proxy', url: 'http://127.0.0.1:7891' },
        },
      },
    })
    expect(() => Config({ providers: { x: { models: { m: { mode: 'socks' as never } } } } })).toThrow()
  })

  it('marks only the outer sections volatile', () => {
    const serialized = JSON.stringify(Config.toJSON())
    expect(serialized.match(/"volatile":true/g) ?? []).toHaveLength(2)
  })
```

运行确认失败：`npm test -- tests/config.test.ts`（期望：`models` 字段缺失断言失败）。

- [ ] **Step 2: 改 `src/config.ts`**

在 `ProviderProxyConfig` 接口上方新增独立类型，并给接口加可选字段：

```ts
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
```

新增 Schema 并在 `ProviderProxyConfig` Schema 中挂载（**不要**给 models 加 `.volatile()`）：

```ts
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
```

- [ ] **Step 3: 跑测试与类型检查（绿）**

运行：`npm test -- tests/config.test.ts` → 全部通过；`npm run typecheck` → 无错误。

- [ ] **Step 4: 提交**

```bash
git add src/config.ts tests/config.test.ts
git commit -m "feat: add nested per-model proxy config"
```

---

### Task 2: 路由表扩充复合键（`src/provider-routes.ts`）

**Files:**
- Modify: `src/provider-routes.ts`
- Create: `tests/provider-routes.test.ts`
- Test: `tests/provider-routes.test.ts`

- [ ] **Step 1: 先写测试（红）**

新建 `tests/provider-routes.test.ts`：

```ts
import { describe, expect, it } from 'vitest'
import { createRouteTable, modelRouteKey } from '../src/provider-routes.ts'

const proxy = 'http://127.0.0.1:7891'

describe('createRouteTable with model exceptions', () => {
  it('shares one dispatcher between a provider route and a model route on the same URL', async () => {
    const { table, issues } = createRouteTable({
      openai: { enabled: true, mode: 'proxy', url: proxy, models: { 'gpt-5': { enabled: true, mode: 'proxy', url: proxy } } },
    })
    expect(issues).toEqual([])
    expect(table.routes.get(modelRouteKey('openai', 'gpt-5'))!.dispatcher).toBe(table.routes.get('openai')!.dispatcher)
    await table.close()
  })

  it('shares the direct dispatcher and keeps model exceptions of a disabled provider', async () => {
    const { table } = createRouteTable({
      openai: { enabled: false, mode: 'direct', url: '', models: { 'gpt-5-mini': { enabled: true, mode: 'direct', url: '' }, off: { enabled: false, mode: 'proxy', url: proxy } } },
    })
    expect(table.routes.has('openai')).toBe(false)
    expect(table.routes.has(modelRouteKey('openai', 'gpt-5-mini'))).toBe(true)
    expect(table.routes.has(modelRouteKey('openai', 'off'))).toBe(false)
    await table.close()
  })

  it('reports a bad model URL as a model issue and skips only that entry', async () => {
    const { table, issues } = createRouteTable({
      openai: { enabled: true, mode: 'proxy', url: proxy, models: { bad: { enabled: true, mode: 'proxy', url: 'socks5://127.0.0.1:1080' } } },
    })
    expect(issues).toHaveLength(1)
    expect(issues[0]!.provider).toBe('openai')
    expect(issues[0]!.model).toBe('bad')
    expect(issues[0]!.message).toContain('SOCKS')
    expect(table.routes.has('openai')).toBe(true)
    expect(table.routes.has(modelRouteKey('openai', 'bad'))).toBe(false)
    await table.close()
  })
})
```

运行确认失败：`npm test -- tests/provider-routes.test.ts`（期望：`modelRouteKey` 不存在 / 模型路由缺失）。

- [ ] **Step 2: 改 `src/provider-routes.ts`**

`RouteIssue` 增加可选 `model`，并导出复合键工具：

```ts
export interface RouteIssue {
  provider: string
  model?: string
  message: string
}

/** Route-table key for one model exception; NUL keeps slash-bearing model ids unambiguous. */
export function modelRouteKey(provider: string, model: string): string {
  return provider + '\u0000' + model
}
```

把现有提供商循环（第 44–59 行）替换为统一的 `addRoute` + 无条件模型循环。注意守卫重构：提供商级路由只在 `entry.enabled` 时建；模型循环对每个 entry 无条件执行，仅跳过 `model.enabled === false`；坏模型条目只结束自身：

```ts
  const addRoute = (routeKey: string, cfg: { mode: string; url: string }, issue: { provider: string; model?: string }): void => {
    if (cfg.mode === 'direct') {
      routes.set(routeKey, route('direct', () => new (undici().Agent)(), '直连'))
      return
    }
    let url: URL
    try {
      url = parseProxyUrl(cfg.url)
    } catch (error) {
      issues.push({ ...issue, message: (error as Error).message })
      return
    }
    const key = url.href
    routes.set(routeKey, route(key, () => new (undici().ProxyAgent)({ uri: key.replace(/\/$/, '') }), redactProxyUrl(url)))
  }
  for (const [provider, entry] of Object.entries(providers)) {
    if (entry.enabled) addRoute(provider, entry, { provider })
    for (const [modelId, model] of Object.entries(entry.models ?? {})) {
      if (model.enabled === false) continue
      addRoute(modelRouteKey(provider, modelId), model, { provider, model: modelId })
    }
  }
```

同时更新文件头注释与 `createRouteTable` 的 JSDoc：提及模型例外路由与复合键。

- [ ] **Step 3: 跑测试（绿）**

运行：`npm test -- tests/provider-routes.test.ts tests/config.test.ts` → 全部通过。

- [ ] **Step 4: 提交**

```bash
git add src/provider-routes.ts tests/provider-routes.test.ts
git commit -m "feat: build per-model routes in the route table"
```

---

### Task 3: 拦截、系统代理解析与日志（`src/index.ts`、`tests/helpers.ts`、`tests/plugin.test.ts`）

**Files:**
- Modify: `src/index.ts`
- Modify: `tests/helpers.ts`（仅 `stream` 签名）
- Modify: `tests/plugin.test.ts`
- Test: `tests/plugin.test.ts`

- [ ] **Step 1: 先扩 helpers 签名并写插件测试（红）**

`tests/helpers.ts` 的 `stream` 方法签名改为 `{ provider: string; model?: string }`（既有用例不传 model 仍合法）。

在 `tests/plugin.test.ts` 的 `describe('@copylee/dsh-proxy')` 内新增用例（复用顶部假代理 `globalProxy`/`providerProxy`；`direct` 假域名无法解析这一既有手法见 deepseek 用例）：

```ts
  it('routes one model direct while its siblings use the provider proxy', async () => {
    const ctx = fakeContext()
    apply(ctx, Config({
      global: { enabled: true, url: globalProxy.url },
      providers: { anthropic: { url: providerProxy.url, models: { 'claude-mini': { mode: 'direct' } } } },
    }))
    await tick()
    await expect(collect(ctx.stream({ provider: 'anthropic', model: 'claude-mini' }, adapterStream('http://api.anthropic.test/')))).rejects.toThrow()
    expect(providerProxy.hits).toEqual([])
    await collect(ctx.stream({ provider: 'anthropic', model: 'claude-full' }, adapterStream('http://api.anthropic.test/')))
    expect(providerProxy.hits).toEqual(['api.anthropic.test'])
    expect(globalProxy.hits).toEqual([])
    await ctx.dispose()
  })

  it('routes one model through its proxy while the provider is direct', async () => {
    const ctx = fakeContext()
    apply(ctx, Config({
      providers: { anthropic: { mode: 'direct', models: { 'claude-mini': { mode: 'proxy', url: providerProxy.url } } } },
    }))
    await tick()
    await collect(ctx.stream({ provider: 'anthropic', model: 'claude-mini' }, adapterStream('http://api.anthropic.test/')))
    expect(providerProxy.hits).toEqual(['api.anthropic.test'])
    await expect(collect(ctx.stream({ provider: 'anthropic', model: 'claude-full' }, adapterStream('http://api.anthropic.test/')))).rejects.toThrow()
    expect(providerProxy.hits).toEqual(['api.anthropic.test'])
    await ctx.dispose()
  })

  it('keeps model exceptions alive when the provider follows global', async () => {
    const ctx = fakeContext()
    apply(ctx, Config({
      global: { enabled: true, url: globalProxy.url },
      providers: { anthropic: { enabled: false, url: providerProxy.url, models: { 'claude-mini': { mode: 'proxy', url: providerProxy.url } } } },
    }))
    await tick()
    await collect(ctx.stream({ provider: 'anthropic', model: 'claude-mini' }, adapterStream('http://api.anthropic.test/')))
    expect(providerProxy.hits).toEqual(['api.anthropic.test'])
    await collect(ctx.stream({ provider: 'anthropic', model: 'claude-full' }, adapterStream('http://api.anthropic.test/')))
    expect(globalProxy.hits).toEqual(['api.anthropic.test'])
    await ctx.dispose()
  })

  it('falls back to the provider route for a bad model URL and logs a model issue', async () => {
    const ctx = fakeContext()
    apply(ctx, Config({
      providers: { anthropic: { url: providerProxy.url, models: { bad: { mode: 'proxy', url: 'socks5://127.0.0.1:1080' } } } },
    }))
    await tick()
    await collect(ctx.stream({ provider: 'anthropic', model: 'bad' }, adapterStream('http://api.anthropic.test/')))
    expect(providerProxy.hits).toEqual(['api.anthropic.test'])
    expect(ctx.logs.join('\n')).toMatch(/anthropic 模型 bad 的代理未生效.*SOCKS/)
    expect(ctx.logs.join('\n')).not.toContain('\u0000')
    await ctx.dispose()
  })

  it('applies a model exception added by a volatile update', async () => {
    const ctx = fakeContext()
    const live = liveConfig({ global: { enabled: false, url: '', noProxy: [] }, providers: { anthropic: { enabled: true, mode: 'proxy', url: providerProxy.url, models: {} } } })
    apply(ctx, live.config)
    await tick()
    await collect(ctx.stream({ provider: 'anthropic', model: 'claude-mini' }, adapterStream('http://api.anthropic.test/')))
    expect(providerProxy.hits).toEqual(['api.anthropic.test'])
    live.set({ providers: { anthropic: { enabled: true, mode: 'proxy', url: providerProxy.url, models: { 'claude-mini': { enabled: true, mode: 'direct', url: '' } } } } })
    ctx.emit('loader/volatile-update', [['providers']])
    await tick()
    await expect(collect(ctx.stream({ provider: 'anthropic', model: 'claude-mini' }, adapterStream('http://api.anthropic.test/')))).rejects.toThrow()
    expect(providerProxy.hits).toEqual(['api.anthropic.test'])
    await ctx.dispose()
  })
```

并在文件末尾（既有 system 用例旁）新增模型级 system 用例（沿用其 env 设置/恢复手法；注意在 `finally` 里先 `dispose` 再恢复 env）：

```ts
it('routes a model-level system exception independently of the provider mode', async () => {
  const before = process.env.HTTPS_PROXY
  process.env.HTTPS_PROXY = providerProxy.url
  const ctx = fakeContext()
  try {
    apply(ctx, Config({
      global: { enabled: true, url: globalProxy.url },
      providers: { openai: { mode: 'proxy', url: globalProxy.url, models: { 'gpt-x': { mode: 'system' } } } },
    }))
    await tick(200)
    await collect(ctx.stream({ provider: 'openai', model: 'gpt-x' }, adapterStream('http://api.openai.test/')))
    expect(providerProxy.hits).toEqual(['api.openai.test'])
    await collect(ctx.stream({ provider: 'openai', model: 'gpt-y' }, adapterStream('http://api.openai.test/')))
    expect(globalProxy.hits).toEqual(['api.openai.test'])
  } finally {
    await ctx.dispose()
    if (before === undefined) delete process.env.HTTPS_PROXY
    else process.env.HTTPS_PROXY = before
  }
})
```

运行确认失败：`npm test -- tests/plugin.test.ts`（期望：模型 direct 例外不生效而走代理、日志无模型分支等失败；既有用例保持通过）。

- [ ] **Step 2: 改 `src/index.ts` 拦截与日志**

导入补 `modelRouteKey`，类型导出补 `ModelProxyConfig`：

```ts
import { Config, type ModelProxyConfig, type ProviderProxyConfig, type ProxySettings } from './config.ts'
import { createRouteTable, modelRouteKey, type RouteTable } from './provider-routes.ts'
export type { GlobalProxyConfig, ModelProxyConfig, ProviderProxyConfig, ProxySettings } from './config.ts'
```

`updateProviders` 的两处日志改为按 `issue.model` 分支、成功日志拆分复合键（无 model 的 issue 保持既有格式）：

```ts
    for (const issue of issues) logger.warn(issue.model === undefined
      ? `提供商 ${issue.provider} 的代理未生效：${issue.message}`
      : `提供商 ${issue.provider} 模型 ${issue.model} 的代理未生效：${issue.message}`)
    for (const [key, route] of next.routes) {
      const sep = key.indexOf('\u0000')
      logger.info(`提供商 ${sep < 0 ? key : `${key.slice(0, sep)}/${key.slice(sep + 1)}`} → ${route.label}`)
    }
```

拦截器查找顺序（替换现 148–151 行）：

```ts
      const stopStream = llmCtx.on('llm/stream', (options: { provider?: string; model?: string }, next: () => AsyncIterable<unknown>) => {
        const route = options.provider === undefined
          ? undefined
          : (options.model === undefined ? undefined : table.routes.get(modelRouteKey(options.provider, options.model)))
            ?? table.routes.get(options.provider)
        return route === undefined ? next() : router.wrap(route.dispatcher, next)
      }, { global: true })
```

`discoverModels` 补丁保持只查提供商级键（请求里没有 model 字段，设计 4.4 已知局限），不改代码，仅在该处上方补一行注释说明。

- [ ] **Step 3: 系统代理解析递归化**

在 `snapshot` 下方新增两个模块级小函数：

```ts
/** Whether any enabled provider- or model-level entry needs system proxy detection. */
function needsSystemProxy(providers: Readonly<Record<string, ProviderProxyConfig>>): boolean {
  return Object.values(providers).some(entry =>
    (entry.enabled && entry.mode === 'system')
    || Object.values(entry.models ?? {}).some(m => m.enabled !== false && m.mode === 'system'))
}

/** Resolve `system` entries (provider and model level) to the detected proxy, without mutating the snapshot. */
function resolveSystemProxyUrls(providers: Readonly<Record<string, ProviderProxyConfig>>, url: string): Record<string, ProviderProxyConfig> {
  let changed = false
  const resolved = Object.fromEntries(Object.entries(providers).map(([id, entry]) => {
    let next = entry
    if (entry.models !== undefined) {
      let modelsChanged = false
      const models = Object.fromEntries(Object.entries(entry.models).map(([modelId, model]) => {
        if (model.mode !== 'system') return [modelId, model]
        modelsChanged = true
        return [modelId, { ...model, mode: 'proxy' as const, url }]
      }))
      if (modelsChanged) next = { ...next, models }
    }
    if (entry.mode === 'system') next = { ...next, mode: 'proxy' as const, url }
    if (next !== entry) changed = true
    return [id, next]
  }))
  return changed ? resolved : providers
}
```

`reconcile` 中把触发条件与映射替换为：

```ts
    if (needsSystemProxy(settings.providers)) {
      void detect().then(system => {
        if (stopped || current !== generation) return
        const resolved = resolveSystemProxyUrls(settings.providers, system?.url ?? '')
        const key = JSON.stringify(resolved)
        if (key !== resolvedKey) { resolvedKey = key; updateProviders(resolved) }
      }).catch(error => logger.warn(`系统代理检测失败：${String(error)}`))
    } else {
```

轮询条件同步（现第 128 行）：

```ts
    const poll = setInterval(() => { const providers = snapshot(config).providers; if (snapshot(config).global.mode === 'system' || needsSystemProxy(providers)) reconcile() }, 30_000)
```

- [ ] **Step 4: 跑测试（绿）**

运行：`npm test -- tests/plugin.test.ts` → 全部通过（含既有 volatile/系统代理用例）；`npm run typecheck` → 无错误。

- [ ] **Step 5: 提交**

```bash
git add src/index.ts tests/helpers.ts tests/plugin.test.ts
git commit -m "feat: route model requests through per-model exceptions"
```

---

### Task 4: 模型目录端点（`src/status-route.ts`、`src/proxy-url.ts`、`src/index.ts` 注册）

**Files:**
- Modify: `src/proxy-url.ts`
- Modify: `src/status-route.ts`
- Modify: `src/index.ts`（`LlmService`/`ProxyContext` 与 webServer 注册）
- Create: `tests/models-route.test.ts`
- Test: `tests/models-route.test.ts`、`tests/proxy-url.test.ts`

- [ ] **Step 1: 先写脱敏与端点测试（红）**

`tests/proxy-url.test.ts` 导入补 `redactUrlCredentials` 并新增用例：

```ts
  it('redacts credentials inside free-text messages', () => {
    const text = 'fetch http://alice:s3cret@127.0.0.1:7890/v1/models failed'
    expect(redactUrlCredentials(text)).not.toContain('s3cret')
    expect(redactUrlCredentials(text)).toContain('http://***@127.0.0.1:7890')
  })
```

新建 `tests/models-route.test.ts`（复刻 `tests/system-proxy.test.ts` status bridge 的假 req/res 手法；body 以异步迭代器喂入）：

```ts
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import { PROVIDER_MODELS_PATH, providerModelsRoute } from '../src/status-route.ts'

const invoke = async (route: ReturnType<typeof providerModelsRoute>, req: IncomingMessage, peer?: object) => {
  let status = 0, body = ''
  const res = { writeHead: (code: number) => { status = code }, end: (value: string) => { body = value } } as unknown as ServerResponse
  await route.handler(req, res, peer)
  return { status, body: JSON.parse(body) as any }
}

const request = (body: unknown, overrides: Record<string, unknown> = {}) => ({
  method: 'POST',
  socket: { remoteAddress: '127.0.0.1' },
  headers: { host: 'localhost:3000' },
  ...overrides,
  async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)) },
}) as unknown as IncomingMessage

const peer = { signal: new AbortController().signal }

describe('provider models bridge', () => {
  it('requires host authentication', () => {
    expect(providerModelsRoute(() => undefined).auth).toBe('required')
    expect(PROVIDER_MODELS_PATH).toBe('/api/dsh-proxy/provider-models')
  })

  it('returns id/name pairs and calls listModels as a method', async () => {
    const llm = {
      prefix: 'm:',
      async listModels(this: { prefix: string }, provider: string) {
        return [{ id: 'gpt-5', name: `${this.prefix}${provider}`, modalities: ['text'] }]
      },
    }
    const route = providerModelsRoute(() => llm)
    const { status, body } = await invoke(route, request({ provider: 'openai' }))
    expect(status).toBe(200)
    expect(body).toEqual({ ok: true, value: { models: [{ id: 'gpt-5', name: 'm:openai' }] } })
  })

  it('rejects cross-origin and non-POST requests with the error package', async () => {
    const route = providerModelsRoute(() => ({ async listModels() { return [] } }))
    const cross = await invoke(route, request({ provider: 'openai' }, { headers: { host: 'localhost:3000', origin: 'https://evil.test' } }), peer)
    expect(cross.status).toBe(403)
    expect(cross.body.ok).toBe(false)
    expect(typeof cross.body.error.message).toBe('string')
    const get = await invoke(route, request(undefined, { method: 'GET' }))
    expect(get.status).toBe(405)
    expect(get.body.ok).toBe(false)
  })

  it('validates the request body', async () => {
    const route = providerModelsRoute(() => ({ async listModels() { return [] } }))
    expect((await invoke(route, request('not json'))).status).toBe(400)
    expect((await invoke(route, request({ provider: '' }))).status).toBe(400)
    expect((await invoke(route, request({ provider: 'x'.repeat(257) }))).status).toBe(400)
    expect((await invoke(route, request({ provider: 'a\u0007b' }))).status).toBe(400)
    expect((await invoke(route, request('x'.repeat(17 * 1024)))).status).toBe(400)
  })

  it('degrades a throwing listModels to an empty list with a redacted error', async () => {
    const route = providerModelsRoute(() => ({
      async listModels() { throw new Error(`fetch http://user:secret@127.0.0.1:9 failed ${'x'.repeat(400)}`) },
    }))
    const { status, body } = await invoke(route, request({ provider: 'openai' }))
    expect(status).toBe(200)
    expect(body.value.models).toEqual([])
    expect(body.value.error).not.toContain('secret')
    expect(body.value.error.length).toBeLessThanOrEqual(256)
  })

  it('reports a missing service as 500 with the error package', async () => {
    const route = providerModelsRoute(() => undefined)
    const { status, body } = await invoke(route, request({ provider: 'openai' }))
    expect(status).toBe(500)
    expect(body.ok).toBe(false)
    expect(typeof body.error.message).toBe('string')
  })
})
```

运行确认失败：`npm test -- tests/models-route.test.ts tests/proxy-url.test.ts`（期望：导出不存在）。

- [ ] **Step 2: `src/proxy-url.ts` 新增脱敏小工具**

在 `redactProxyUrl` 下方新增：

```ts
/** Mask credentials in URLs embedded in free-text error messages. */
export function redactUrlCredentials(text: string): string {
  return text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1***@')
}
```

- [ ] **Step 3: `src/status-route.ts` 新增端点（复刻 statusRoute 模式）**

导入补 `redactUrlCredentials`；`statusRoute` 不动（其裸 `{ ok: false }` + 状态码行为保持不变），新端点 handler 内自带同款 `send` 闭包。新增：

```ts
export const PROVIDER_MODELS_PATH = '/api/dsh-proxy/provider-models'

/** The slice of the host `llm` service this endpoint forwards to. */
export interface ModelCatalogService {
  listModels?: (provider: string) => Promise<readonly { id: string; name: string }[]>
}

const MAX_BODY_BYTES = 16 * 1024

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > MAX_BODY_BYTES) throw new Error('BODY_TOO_LARGE')
    chunks.push(buf)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function isUsableProviderId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\u0000-\u001F\u007F]/.test(value)
}

export function providerModelsRoute(getLlm: () => ModelCatalogService | undefined | null) {
  return {
    kind: 'exact' as const,
    path: PROVIDER_MODELS_PATH,
    auth: 'required' as const,
    async handler(req: IncomingMessage, res: ServerResponse, peer?: object) {
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify(body))
      }
      const fail = (status: number, message: string) => send(status, { ok: false, error: { message } })
      if (!isAllowedRequest(req, peer)) return fail(403, 'Forbidden')
      if (req.method !== 'POST') return fail(405, 'Method Not Allowed')
      let parsed: unknown
      try {
        parsed = JSON.parse(await readBody(req))
      } catch (error) {
        return fail(400, error instanceof Error && error.message === 'BODY_TOO_LARGE' ? '请求体过大' : '请求体不是合法 JSON')
      }
      const provider = isObjectBody(parsed) ? parsed.provider : undefined
      if (!isUsableProviderId(provider)) return fail(400, 'provider 无效')
      const llm = getLlm()
      const listModels = llm?.listModels
      if (typeof listModels !== 'function') return fail(500, '模型目录服务不可用')
      try {
        const models = await listModels.call(llm, provider)
        send(200, {
          ok: true,
          value: {
            models: models
              .filter(item => typeof item?.id === 'string' && item.id !== '')
              .map(item => ({ id: item.id, name: typeof item.name === 'string' && item.name !== '' ? item.name : item.id })),
          },
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        send(200, { ok: true, value: { models: [], error: redactUrlCredentials(message).slice(0, 256) || '模型目录拉取失败' } })
      }
    },
  }
}

function isObjectBody(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
```

- [ ] **Step 4: `src/index.ts` 注册端点（不改既有注入依赖）**

`LlmService` 本地接口补方法与 `ProxyContext` 补 `get`：

```ts
interface LlmService {
  discoverModels?: (settingsNs: string, request: { provider?: string }, signal?: AbortSignal) => Promise<unknown>
  listModels?: (provider: string) => Promise<readonly { id: string; name: string }[]>
}

interface ProxyContext {
  effect(execute: () => (() => unknown) | void, label?: string): unknown
  on(name: string, listener: (...args: any[]) => any, options?: { global?: boolean }): () => void
  inject(deps: string[], callback: (ctx: ProxyContext) => void): unknown
  get(name: string): unknown
  logger(name: string): { info(message: string): void; warn(message: string): void }
  webServer: { register(route: ReturnType<typeof statusRoute> | ReturnType<typeof providerModelsRoute>): () => void }
  llm: LlmService
}
```

`webServer` 注入回调内同时注册两个端点；`getLlm` 用 `ctx.get('llm')`（禁止 `ctx.llm` 属性访问——真实 Cordis reflect 代理在未 inject 时直接抛错）：

```ts
  ctx.inject(['webServer'], serverCtx => {
    serverCtx.effect(() => {
      const offStatus = serverCtx.webServer.register(statusRoute(detect))
      const offModels = serverCtx.webServer.register(providerModelsRoute(() => ctx.get('llm') as ModelCatalogService | undefined))
      return () => { offModels(); offStatus() }
    }, 'dsh-proxy: web bridges')
  })
```

导入补 `providerModelsRoute`、`type ModelCatalogService`。

- [ ] **Step 5: 跑测试（绿）**

运行：`npm test -- tests/models-route.test.ts tests/proxy-url.test.ts tests/system-proxy.test.ts` → 全部通过；`npm run typecheck` → 无错误。

- [ ] **Step 6: 提交**

```bash
git add src/status-route.ts src/proxy-url.ts src/index.ts tests/models-route.test.ts tests/proxy-url.test.ts
git commit -m "feat: forward provider model catalog through a local bridge"
```

---

### Task 5: 客户端纯模型（`src/client/model.ts`）

**Files:**
- Modify: `src/client/model.ts`
- Modify: `tests/client-model.test.ts`
- Test: `tests/client-model.test.ts`

- [ ] **Step 1: 先更新/补测试（红）**

现有用例中所有 `ProviderDraft` 字面量与 `draftFrom` 期望补 `models: {}`（提供商级与模型级共用同一形状），并更新往返期望：无模型的提供商条目在 `settingsFrom` 输出时**不写** `models` 键（保持既有存储形状不变）。

新增用例：

```ts
  it('round-trips model exceptions', () => {
    const stored = {
      global: { enabled: false, url: '', noProxy: [] },
      providers: {
        openai: {
          enabled: true, mode: 'proxy', url: 'http://127.0.0.1:7890',
          models: {
            'gpt-5-mini': { enabled: true, mode: 'direct', url: '' },
            'gpt-4.1-mini': { enabled: true, mode: 'system', url: '' },
            parked: { enabled: false, mode: 'proxy', url: 'http://127.0.0.1:1' },
          },
        },
        anthropic: { enabled: false, mode: 'proxy', url: '', models: { 'claude-mini': { enabled: true, mode: 'proxy', url: 'http://127.0.0.1:7891' } } },
      },
    }
    const draft = draftFrom(stored)
    expect(draft.providers.openai?.models).toEqual({
      'gpt-5-mini': { choice: 'direct', url: '', models: {} },
      'gpt-4.1-mini': { choice: 'system', url: '', models: {} },
      parked: { choice: 'global', url: 'http://127.0.0.1:1', models: {} },
    })
    expect(settingsFrom(draft)).toEqual({
      global: { enabled: false, url: '', noProxy: [] },
      providers: {
        openai: {
          enabled: true, mode: 'proxy', url: 'http://127.0.0.1:7890',
          models: {
            'gpt-5-mini': { enabled: true, mode: 'direct', url: '' },
            'gpt-4.1-mini': { enabled: true, mode: 'system', url: '' },
          },
        },
        anthropic: { enabled: false, mode: 'proxy', url: '', models: { 'claude-mini': { enabled: true, mode: 'proxy', url: 'http://127.0.0.1:7891' } } },
      },
    })
  })

  it('tolerates malformed models data', () => {
    const draft = draftFrom({ providers: { x: { enabled: true, mode: 'proxy', url: '', models: { good: { mode: 'direct' }, bad: 42, weird: { mode: 'socks', url: 'http://127.0.0.1:1' } } }, y: { models: 'nope' } } })
    expect(draft.providers.x?.models).toEqual({
      good: { choice: 'direct', url: '', models: {} },
      weird: { choice: 'proxy', url: 'http://127.0.0.1:1', models: {} },
    })
    expect(draft.providers.y?.models).toEqual({})
  })

  it('validates model proxy URLs under provider/model keys', () => {
    const errors = validate({
      global: { enabled: false, url: '', noProxyText: '' },
      providers: {
        a: { choice: 'proxy', url: 'http://127.0.0.1:7890', models: { m1: { choice: 'proxy', url: 'socks5://x:1', models: {} }, m2: { choice: 'direct', url: 'nonsense', models: {} } } },
      },
    })
    expect(Object.keys(errors)).toEqual(['a/m1'])
  })
```

运行确认失败：`npm test -- tests/client-model.test.ts`。

- [ ] **Step 2: 改 `src/client/model.ts`**

`ProviderDraft` 递归化（模型级 choice 中 `'global'` 语义为「跟随提供商」）：

```ts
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
```

`draftFrom` 抽一个共用入口函数逐项递归读 `models`（非对象条目跳过；`enabled === false` → `'global'`；mode 缺省/非法 → `'proxy'`，与提供商级口径一致；嵌套层级只读一层，模型条目自身的 `models` 恒为 `{}`）：

```ts
function draftEntry(raw: Record<string, any>): ProviderDraft {
  const url = typeof raw.url === 'string' ? raw.url : ''
  const enabled = raw.enabled !== false
  const choice: ProviderChoice = !enabled ? 'global' : raw.mode === 'direct' ? 'direct' : raw.mode === 'system' ? 'system' : 'proxy'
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
```

`draftFrom` 的提供商循环改为 `draft.providers[id] = draftEntry(raw)`。

`settingsFrom` 增加模型转换：choice 为 `'global'` 的模型条目**不写入**（删除语义）；提供商条目在「非 global、或保留了 URL、或存在可写模型例外」时写出（后者写 `enabled: false` 形态，保证「提供商跟随全局但有模型例外」可保存）：

```ts
function modelsFrom(models: Record<string, ProviderDraft>): Record<string, ModelProxyConfig> | undefined {
  const out: Record<string, ModelProxyConfig> = {}
  for (const [modelId, entry] of Object.entries(models)) {
    if (entry.choice === 'global') continue
    out[modelId] = { enabled: true, mode: entry.choice, url: entry.choice === 'proxy' ? entry.url.trim() : '' }
  }
  return Object.keys(out).length > 0 ? out : undefined
}
```

`settingsFrom` 主循环改为（导入类型补 `ModelProxyConfig`）：

```ts
  for (const [id, entry] of Object.entries(draft.providers)) {
    const url = entry.url.trim()
    const models = modelsFrom(entry.models ?? {})
    if (entry.choice === 'global') {
      if (url !== '' || models !== undefined) providers[id] = { enabled: false, mode: 'proxy', url, ...(models === undefined ? {} : { models }) }
    } else {
      providers[id] = { enabled: true, mode: entry.choice, url: entry.choice === 'proxy' ? url : '', ...(models === undefined ? {} : { models }) }
    }
  }
```

`validate` 在提供商循环内追加模型校验（错误键 `${providerId}/${modelId}`）：

```ts
  for (const [id, entry] of Object.entries(draft.providers)) {
    if (entry.choice === 'proxy') check(id, entry.url)
    for (const [modelId, model] of Object.entries(entry.models ?? {})) {
      if (model.choice === 'proxy') check(`${id}/${modelId}`, model.url)
    }
  }
```

- [ ] **Step 3: 跑测试（绿）**

运行：`npm test -- tests/client-model.test.ts` → 全部通过；`npm run typecheck` → 无错误（既有手写 Draft 字面量缺 `models` 处按编译器报错逐个补 `models: {}`）。

- [ ] **Step 4: 提交**

```bash
git add src/client/model.ts tests/client-model.test.ts
git commit -m "feat: carry per-model exceptions in the settings draft"
```

---

### Task 6: 文案字典（`src/client/locales.ts`）

**Files:**
- Modify: `src/client/locales.ts`
- Test: `npm run typecheck`（`en: Record<LocaleKey, string>` 编译期强制双语同步，无 DOM 测试基建）

- [ ] **Step 1: `zh` 新增键（追加在 `unsaved` 之前或之后均可，保持两字典同名同位）**

```ts
  modelException: '个模型例外',
  modelExceptions: '个模型例外',
  model: '个模型',
  models: '个模型',
  followProvider: '跟随提供商',
  directHint: '不使用任何代理',
  modelExceptionsHint: '未设例外的模型跟随本行提供商的代理设置；模型 id 精确匹配，区分大小写。',
  noModelExceptions: '暂无模型例外。',
  addModelException: '添加例外',
  deleteModelException: '删除模型例外',
  modelAlreadySet: '已单独设置',
  modelNotInCatalog: '未在当前目录中找到',
  modelId: '模型 id',
  modelCatalogLoading: '正在加载模型目录…',
  modelCatalogFailed: '未能加载模型目录，可直接输入模型 id',
  modelCatalogEmpty: '该提供商暂无可列出的模型，可直接输入模型 id',
  modelCatalogFooter: '输入关键字缩小范围，也可直接输入完整 id 添加',
  providerFilterPlaceholder: '筛选提供商或模型',
  noProviderMatches: '没有匹配的提供商',
  expandProvider: '展开模型例外',
  collapseProvider: '收起模型例外',
```

同时更新 `providersHint`：

```ts
  providersHint: '只影响该提供商的模型请求（含“获取可用模型”），优先级高于全局代理。展开一行可给个别模型设置例外路由，模型例外优先于提供商级设置。',
```

- [ ] **Step 2: `en` 同名同步（单复数按计数选键：英文 `1 exception` / `N exceptions`）**

```ts
  modelException: 'model exception',
  modelExceptions: 'model exceptions',
  model: 'model',
  models: 'models',
  followProvider: 'Follow provider',
  directHint: 'No proxy',
  modelExceptionsHint: 'Models without an exception follow this provider’s setting above. Model ids match exactly and are case-sensitive.',
  noModelExceptions: 'No model exceptions yet.',
  addModelException: 'Add exception',
  deleteModelException: 'Delete model exception',
  modelAlreadySet: 'Set separately',
  modelNotInCatalog: 'Not in the current catalog',
  modelId: 'Model id',
  modelCatalogLoading: 'Loading the model catalog…',
  modelCatalogFailed: 'Could not load the model catalog; type a model id directly',
  modelCatalogEmpty: 'This provider has no listable models; type a model id directly',
  modelCatalogFooter: 'Type to narrow the list, or enter a full model id',
  providerFilterPlaceholder: 'Filter providers or models',
  noProviderMatches: 'No matching providers',
  expandProvider: 'Expand model exceptions',
  collapseProvider: 'Collapse model exceptions',
```

并更新英文 `providersHint`：

```ts
  providersHint: 'Affects only that provider\'s model requests (including "Fetch available models") and takes precedence over the global proxy. Expand a row to give individual models their own route; a model exception wins over the provider setting.',
```

- [ ] **Step 3: 验证并提交**

运行：`npm run typecheck` → 无错误（漏键会编译失败）。

```bash
git add src/client/locales.ts
git commit -m "feat: add model-exception copy in both locales"
```

---

### Task 7: 模型下拉组件（新建 `src/client/model-picker.ts`）

**Files:**
- Create: `src/client/model-picker.ts`
- Test: `npm run typecheck` + Task 10 手工核查（无 jsdom 基建，不写 DOM 测试）

设计要点（方案 B 已批准语义）：镜像 `provider-picker.ts` 的浮动菜单交互并移植 `select.ts` 的 Home/End；`onChange` **不 trim**；回车三分支——高亮未保存项时仅填入、高亮与文本精确一致时添加、无高亮时按文本添加（后两者统一走 `onSubmit(value)`，由父层 trim/去重）；已设例外的模型灰显不可选；导航跳过灰显项；菜单底部显示计数脚注。

- [ ] **Step 1: 新建组件**

```ts
import * as React from 'react'
import type { ModelCatalogEntry } from './model.ts'
const h = React.createElement

/**
 * Editable model-id suggestions with lazy catalog loading. Mirrors the
 * provider picker's floating menu; adds Home/End from the mode Select and
 * submit semantics for adding an exception.
 */
export function ModelPicker({ value, options, taken, disabled, label, placeholder, loading, loadFailed, footerText, loadingText, failedText, emptyText, takenText, onChange, onSubmit, onOpen }: {
  value: string
  options: readonly ModelCatalogEntry[]
  /** Model ids that already have an exception: shown greyed out and unselectable. */
  taken: ReadonlySet<string>
  disabled: boolean
  label: string
  placeholder: string
  loading: boolean
  loadFailed: boolean
  footerText?: string
  loadingText: string
  failedText: string
  emptyText: string
  takenText: string
  onChange(value: string): void
  onSubmit(value: string): void
  onOpen(): void
}) {
  const id = React.useId()
  const input = React.useRef<HTMLInputElement>(null)
  const list = React.useRef<HTMLDivElement>(null)
  const [open, setOpen] = React.useState(false)
  const [active, setActive] = React.useState(-1)
  const [pos, setPos] = React.useState<React.CSSProperties>({})
  const query = value.trim().toLowerCase()
  const filtered = options.filter(row => row.id.toLowerCase().includes(query) || row.name.toLowerCase().includes(query))
  const visible = open && !disabled
  const selectable = filtered.map((row, i) => taken.has(row.id) ? -1 : i).filter(i => i >= 0)
  const place = React.useCallback(() => {
    const r = input.current?.getBoundingClientRect()
    if (!r) return
    const below = window.innerHeight - r.bottom - 12
    const above = r.top - 12
    const up = below < Math.min(filtered.length * 34 + 8, 220) && above > below
    const width = Math.min(Math.max(r.width, 200), 440, window.innerWidth - 16)
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), width,
      maxHeight: Math.max(0, Math.min(280, (up ? above : below) - 4)),
      ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) })
  }, [filtered.length])
  React.useEffect(() => {
    if (!visible) return
    place()
    const pointer = (e: PointerEvent) => {
      if (!list.current?.contains(e.target as Node) && !input.current?.contains(e.target as Node)) setOpen(false)
    }
    const scroll = (e: Event) => { if (!list.current?.contains(e.target as Node)) place() }
    document.addEventListener('pointerdown', pointer, true)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', place)
    return () => {
      document.removeEventListener('pointerdown', pointer, true)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', place)
    }
  }, [visible, place])
  React.useEffect(() => {
    if (visible && active >= 0) list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [visible, active])
  const openMenu = () => { if (disabled) return; place(); setOpen(true); onOpen() }
  const choose = (index: number) => {
    const row = filtered[index]
    if (disabled || row === undefined || taken.has(row.id)) return
    onChange(row.id)
    setOpen(false)
    setActive(-1)
    input.current?.focus()
  }
  const move = (dir: 1 | -1) => {
    if (selectable.length === 0) { setActive(-1); return }
    const at = selectable.indexOf(active)
    setActive(at < 0
      ? (dir > 0 ? selectable[0]! : selectable[selectable.length - 1]!)
      : selectable[(at + dir + selectable.length) % selectable.length]!)
  }
  const statusText = loading && filtered.length === 0 ? loadingText
    : loadFailed && filtered.length === 0 ? failedText
    : !loading && filtered.length === 0 ? emptyText
    : undefined
  return h('div', { style: { flex: 1, minWidth: 0 } },
    h('input', {
      ref: input, className: 'dshp-select', value, disabled, placeholder, spellCheck: false, autoComplete: 'off',
      role: 'combobox', 'aria-label': label, 'aria-autocomplete': 'list', 'aria-expanded': visible,
      'aria-controls': visible ? `${id}-list` : undefined,
      'aria-activedescendant': visible && active >= 0 ? `${id}-${active}` : undefined,
      style: { cursor: 'text', fontFamily: 'var(--ds-font-family-code, monospace)' },
      onFocus: openMenu, onClick: openMenu,
      onBlur: () => { setOpen(false); setActive(-1) },
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => { onChange(e.target.value); setActive(-1); setOpen(true); onOpen() },
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') { e.preventDefault(); setOpen(false); setActive(-1) }
        else if (e.key === 'Tab') setOpen(false)
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault(); place(); setOpen(true); onOpen()
          move(e.key === 'ArrowDown' ? 1 : -1)
        } else if (e.key === 'Home' || e.key === 'End') {
          if (!visible) return
          e.preventDefault()
          setActive(selectable.length === 0 ? -1 : e.key === 'Home' ? selectable[0]! : selectable[selectable.length - 1]!)
        } else if (e.key === 'Enter') {
          e.preventDefault()
          // Highlighted unsaved entry: fill only. Otherwise submit the typed text
          // (covers both "highlight equals text" and "no highlight" branches).
          if (visible && active >= 0) choose(active)
          else onSubmit(value)
        }
      },
    }),
    visible ? h('div', { ref: list, id: `${id}-list`, role: 'listbox', 'aria-label': label, className: 'dshp-menu', style: pos },
      statusText !== undefined ? h('div', { className: 'dshp-option', style: { color: 'var(--dsw-alias-label-tertiary, #888)', cursor: 'default' } }, statusText) : null,
      ...filtered.map((row, i) => {
        const isTaken = taken.has(row.id)
        return h('div', {
          key: row.id, id: `${id}-${i}`, role: 'option', 'aria-selected': row.id === value, 'aria-disabled': isTaken || undefined,
          'data-index': i, 'data-active': !isTaken && i === active, className: 'dshp-option',
          style: isTaken ? { opacity: 0.45, cursor: 'default' } : undefined,
          onPointerMove: () => { if (!isTaken) setActive(i) },
          onPointerDown: (e: React.PointerEvent) => e.preventDefault(),
          onClick: () => choose(i),
        }, h('span', { style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'var(--ds-font-family-code, monospace)' }, title: row.id }, row.name === row.id ? row.id : `${row.id} · ${row.name}`),
        isTaken ? h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary, #888)' } }, takenText)
          : row.id === value ? h('span', { 'aria-hidden': true }, '✓') : null)
      }),
      footerText === undefined ? null : h('div', { style: { padding: '6px 8px 2px', fontSize: 11, color: 'var(--dsw-alias-label-tertiary, #888)' } }, footerText)) : null)
}
```

- [ ] **Step 2: 验证并提交**

运行：`npm run typecheck` → 无错误。

```bash
git add src/client/model-picker.ts
git commit -m "feat: add lazy model picker for exceptions"
```

---

### Task 8: 设置页集成（`src/client/index.ts`）

**Files:**
- Modify: `src/client/index.ts`
- Test: `npm run typecheck`、`npm test`（纯模型部分已由 Task 5 覆盖；本任务的 GUI 行为由 Task 10 手工清单覆盖）

- [ ] **Step 1: Api 与状态**

导入补：

```ts
import { ModelPicker } from './model-picker.ts'
import {
  draftFrom, isProviderId, providerRows, settingsFrom, validate,
  type Draft, type ModelCatalogEntry, type ProviderChoice, type ProviderRow,
} from './model.ts'
```

`Api` 接口加方法：

```ts
  listModels(provider: string): Promise<{ models: ModelCatalogEntry[]; error?: string }>
```

`S` 样式对象追加（复用现有变量；提供商行 grid 在 Step 3 改四列）：

```ts
  expandButton: { width: 28, height: 28, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', borderRadius: 'var(--dsw-radius-md, 8px)' },
  badge: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary, #888)', whiteSpace: 'nowrap' },
  cardHeader: { display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' },
  panel: { display: 'grid', gap: 2, margin: '2px 0 10px 38px', padding: '10px 12px', borderRadius: 'var(--dsw-radius-md, 8px)', background: 'rgba(127,127,127,.05)' },
  exceptionRow: { display: 'grid', gridTemplateColumns: 'minmax(120px, 1.2fr) 200px minmax(160px, 1.4fr) 28px', gap: 10, alignItems: 'center', padding: '6px 0' },
  modelId: { fontSize: 12, fontFamily: 'var(--ds-font-family-code, monospace)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  tag: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary, #888)' },
  deleteButton: { width: 28, height: 28, padding: 0, border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 15, borderRadius: 'var(--dsw-radius-md, 8px)' },
```

`ProxySection` 组件状态追加（展开/筛选为纯前端状态，不进草稿）：

```ts
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>({})
  const [providerFilter, setProviderFilter] = React.useState('')
  const [modelInputs, setModelInputs] = React.useState<Record<string, string>>({})
  const [newModelChoices, setNewModelChoices] = React.useState<Record<string, 'proxy' | 'direct' | 'system'>>({})
  const [catalogs, setCatalogs] = React.useState<Record<string, { status: 'loading' | 'ready' | 'error'; models: ModelCatalogEntry[]; error?: string }>>({})
```

目录加载（懒加载；失败不写 ready，下次打开重试）与添加例外：

```ts
  const loadCatalog = React.useCallback(async (providerId: string) => {
    const current = catalogs[providerId]
    if (current?.status === 'ready' || current?.status === 'loading') return
    setCatalogs(previous => ({ ...previous, [providerId]: { status: 'loading', models: [] } }))
    try {
      const result = await api.listModels(providerId)
      setCatalogs(previous => ({ ...previous, [providerId]: result.error === undefined
        ? { status: 'ready', models: result.models }
        : { status: 'error', models: [], error: result.error } }))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setCatalogs(previous => ({ ...previous, [providerId]: { status: 'error', models: [], error: message === DETECT_FORBIDDEN ? t('detectForbidden') : message } }))
    }
  }, [api, catalogs, t])

  const addModelException = (providerId: string, raw: string) => {
    const modelId = raw.trim()
    if (modelId === '') return
    const existing = draft.providers[providerId]?.models[modelId]
    if (existing !== undefined && existing.choice !== 'global') return
    const choice = newModelChoices[providerId] ?? 'direct'
    edit(next => {
      const provider = next.providers[providerId] ?? { choice: 'global' as const, url: '', models: {} }
      next.providers[providerId] = provider
      provider.models[modelId] = { choice, url: choice === 'proxy' ? provider.url : '', models: {} }
    })
    setModelInputs(previous => ({ ...previous, [providerId]: '' }))
  }
```

`needsSystem` 同口径扩展（替换现第 108 行）：

```ts
  const needsSystem = (draft.global.enabled && draft.global.mode === 'system')
    || Object.values(draft.providers).some(entry => entry.choice === 'system' || Object.values(entry.models).some(model => model.choice === 'system'))
```

- [ ] **Step 2: `createApi` 增加 listModels（先查状态码再解包）**

字面量端点路径与 `detect()` 同风格（客户端包不引用服务端代码）：

```ts
    async listModels(provider: string) {
      const response = await fetch('/api/dsh-proxy/provider-models', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider }),
      })
      if (response.status === 403) throw new Error(DETECT_FORBIDDEN)
      if (!response.ok) throw new Error('Model list unavailable')
      return unwrap(await response.json() as RemoteResult<{ models: ModelCatalogEntry[]; error?: string }>)
    },
```

- [ ] **Step 3: 提供商行改四列 + 展开区渲染**

以下改动逐项落到现有渲染代码：

1. `S.row` 的 `gridTemplateColumns` 改为 `'28px minmax(100px, 1fr) 200px minmax(160px, 1.4fr)'`。
2. 卡片头（现 h3 + hint）包一层 `S.cardHeader`，右侧加筛选输入：

```ts
        h('input', {
          style: { ...S.input, width: 220 }, value: providerFilter, placeholder: t('providerFilterPlaceholder'),
          disabled, spellCheck: false, 'aria-label': t('providerFilterPlaceholder'),
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => setProviderFilter(event.target.value),
        }),
```

3. 筛选在渲染时计算（命中读草稿：名称/id/例外模型 id，大小写不敏感子串）；无命中显示 `t('noProviderMatches')`。`shown.length === 0` 的既有空态文案保持不变，仅在有提供商但无命中时显示新提示。
4. 提供商行map 改为返回 `React.Fragment`（行 + 展开面板）：展开按钮为 chevron SVG（展开时 `transform: 'rotate(180deg)'`），`aria-expanded`，`aria-label` 用 expandProvider/collapseProvider；名称后徽标计数 > 0 时才渲染 `${count} ${t(count === 1 ? 'modelException' : 'modelExceptions')}`（计数为草稿中 choice 非 `global` 的例外数）。提供商 Select 与 url 输入的既有回调必须**保留 `models`**：

```ts
            edit(next => { const previousDraft = next.providers[row.id]; next.providers[row.id] = { choice, url: previousDraft?.url ?? '', models: previousDraft?.models ?? {} } })
```

url 输入回调同理保留 `models`。添加提供商按钮的建草稿处补 `models: {}`。

5. 展开面板：顶部 `S.hint` 显示 `modelExceptionsHint`；条例外行按模型 id 排序（`Object.entries(models).sort(([a], [b]) => a.localeCompare(b))`），每行：
   - 模型 id 格：等宽省略 + `title` 全文；目录已 ready 且不在目录中时附 `S.tag` 显示 `modelNotInCatalog`；
   - Select 四选项（`followProvider`/`system`/`useProxy`/`direct`）：选 `global`（跟随提供商）即从草稿删除该条例外；其余切换 choice 并保留 url；
   - 地址格：proxy → url 输入（错误键 `${row.id}/${modelId}`，在行下方以既有 `S.error` 显示）；system → 与提供商行一致的已检测提示（`system` 状态/`detectError`/`detectText`）；direct → 弱提示 `directHint`；
   - 删除按钮 `×`，`aria-label` 为 `` `${t('deleteModelException')}: ${modelId}` ``，走既有 `edit()` 并置 dirty。
   无例外时显示弱提示 `noModelExceptions`。
6. 添加行（仅展开时存在）：`ModelPicker`（`value=modelInputs[row.id] ?? ''`，`taken` 为 choice 非 global 的既有例外集合，`loading`/`loadFailed`/`footerText` 由 catalogs 状态派生，`onOpen=() => void loadCatalog(row.id)`，`onSubmit=text => addModelException(row.id, text)`）+ 模式 Select（system/proxy/direct，默认 `direct`，状态 `newModelChoices[row.id]`）+「添加例外」按钮（文本 trim 为空或重复时禁用）。`footerText` 仅在 catalog ready 且非空时显示：`` `${models.length} ${t(models.length === 1 ? 'model' : 'models')} · ${t('modelCatalogFooter')}` ``。失败文案：catalog error 为 `detectForbidden` 已在 `loadCatalog` 本地化存入；其余错误拼 `` `${t('modelCatalogFailed')}（${error}）` ``。

- [ ] **Step 4: 跑验证并提交**

运行：`npm run typecheck`、`npm test` → 全绿（GUI 交互留待 Task 10 手工核查）。

```bash
git add src/client/index.ts
git commit -m "feat: settings page model exception editor"
```

---

### Task 9: 文档与样板清理

**Files:**
- Modify: `README.md`、`README.zh.md`
- Delete: 根目录 `mockup-model-exceptions.html`、`mockup-model-exceptions.png`、`mockup-model-exceptions-dropdown.png`（已批准样板，不随插件发布；先用 `Test-Path` 确认存在再删除，删除后 `git status` 不应出现新增跟踪文件）

- [ ] **Step 1: 两份 README 同步更新**

在「How it works / 工作原理」节补一段模型级例外（语义：`providers.<id>.models.<modelId>` 精确匹配、优先级模型 > 提供商 > 全局、模型发现仅跟随提供商级）；配置字段表新增三行：

| 字段 | 说明 |
|---|---|
| `providers.<id>.models.<modelId>.enabled` | 是否启用此模型例外（默认 `true`；`false` 视为无例外） |
| `providers.<id>.models.<modelId>.mode` | `proxy` / `direct` / `system` |
| `providers.<id>.models.<modelId>.url` | `mode: proxy` 时的代理地址 |

配置示例补一个例外条目（如 `gpt-5-mini: { mode: direct }`）；「Limitations / 限制」补：精确匹配区分大小写；「获取可用模型」仅跟随提供商级路由；新旧版本混用同一份配置时旧版设置页保存会丢弃 `models`（设计 3.4）。

- [ ] **Step 2: 删除样板并提交**

```bash
git rm -f --cached mockup-model-exceptions.html mockup-model-exceptions.png mockup-model-exceptions-dropdown.png 2>$null; Remove-Item -ErrorAction SilentlyContinue mockup-model-exceptions.html, mockup-model-exceptions.png, mockup-model-exceptions-dropdown.png; git status --short
git add README.md README.zh.md
git commit -m "docs: document per-model proxy exceptions"
```

（若样板文件从未被 git 跟踪，`git rm --cached` 会报错属预期；以工作区删除干净、`git status` 无残留为准。）

---

### Task 10: 全量验证与实机核查

**Files:**
- 生成物：`lib/`、`client/`（`npm run build` 重新生成并提交）

- [ ] **Step 1: 自动验证**

运行顺序：`npm run typecheck` → `npm test` → `npm run build`，三者均须通过；`git status --short` 确认 `lib/`、`client/` 生成物已更新。

- [ ] **Step 2: 本地 dsh 手工核查清单**（GUI 无 DOM 测试基建，以下逐项实机确认）

1. 打开设置页：不展开任何行时页面不触发任何模型目录请求（观察网络面板或服务端日志）。
2. 展开某提供商：聚焦模型输入框后才拉目录（成功显示列表 + 底部计数脚注；无凭据/失败显示「未能加载模型目录，可直接输入模型 id」且再次打开会重试）。
3. 方向键/Home/End 移动高亮；回车三分支：高亮未存项 → 仅填入；高亮与文本一致 → 添加；无高亮 → 按文本添加；目录外完整 id 直接回车可添加并显示「未在当前目录中找到」弱标签。
4. 已设例外在菜单中灰显「已单独设置」且不可选；添加按钮在空/重复时禁用。
5. 例外行模式切换：跟随提供商 → 行删除；direct → 显示「不使用任何代理」；system → 显示已检测系统代理（真实 URL，非样板静态文案）；proxy → url 输入，非法时保存按钮禁用并在行下报错。
6. 筛选输入提供商名/id/模型 id 可定位折叠中的提供商；无命中显示提示；清除筛选恢复。
7. 徽标计数与草稿一致；保存后刷新页面例外仍在、计数正确；`cordis.patch.yml` 中 `providers.<id>.models` 形状正确。
8. 热更新：保存后下一个模型请求即按新例外路由走（无需重启）。
9. **真实作用域验证（关键，只能实机）**：模型目录端点经 `ctx.get('llm')` 在真实 Cordis 作用域内取服务——有凭据的提供商能拉到列表即证明 `listModels` 方法调用与接收者无误（`tests/helpers.ts` 的 fake inject 不分作用域，测不出此问题）。
10. 旧配置回归：删掉测试例外后刷新，页面与改动前一致。

- [ ] **Step 3: 工作记录**

按 `agentworkrecords/` 既有惯例补一篇工作记录：先读该目录最新一篇的格式，仿照其结构写本任务记录并引用设计文档路径 `docs/superpowers/specs/2026-12-26-model-level-proxy-exceptions-design.md` 与本计划路径；完成后提交：

```bash
git add lib client agentworkrecords
git commit -m "chore: rebuild artifacts and add work record"
```

## Self-review 对照（设计文档 → 任务）

- 设计 §3 配置模型/裁决 → Task 1、Task 3（守卫与日志）、Task 5（global+models 保存形态）。
- 设计 §4 路由（复合键/系统解析/拦截） → Task 2、Task 3。
- 设计 §5 端点（`ctx.get`、错误包、脱敏/截断、body 校验） → Task 4。
- 设计 §6 设置页（方案 B、picker 三分支、懒加载、筛选、徽标） → Task 5–8。
- 设计 §7 测试计划（config/路由/端点/client-model/模型级 volatile/实机清单） → 各任务测试步 + Task 10。
- 设计 §9 文档更新与样板删除 → Task 9、Task 10 Step 3。
- 设计 §10 验收标准 1–5 → Task 3/5 测试断言 + Task 10 Step 1–2。
