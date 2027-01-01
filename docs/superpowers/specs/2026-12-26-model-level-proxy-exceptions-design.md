# 同一提供商内按模型单独设置代理（模型级例外）— 设计文档

- 状态：设计稿。GUI 样板已由用户批准（方案 B）；评审本文档通过后进入实施计划。
- 日期：2026-12-26
- 需求：同一提供商中的不同模型可以自行选择路由——某一个模型走代理、另一个模型直连，互不影响。
- 样板：`mockup-model-exceptions.html`（评审通过后删除，不随插件发布）。

## 1. 背景与目标

现状按提供商粒度路由：提供商下的全部模型共用一条路由。用户希望在提供商级默认路由之上，给个别模型设例外路由，例如：

> OpenAI 整体走 `http://127.0.0.1:7890`，但 `gpt-5-mini` 直连。

目标：

1. 配置层：提供商条目下支持可选的按模型例外字典，优先级为 模型级 > 提供商级 > 全局 > 启动环境。
2. 运行层：`llm/stream` 拦截时先按模型查路由，未命中再回落提供商路由；既有 dispatcher 共享、懒创建、退役优雅关闭等机制原样复用。
3. 设置页：按已批准的方案 B 样板——提供商行不变，展开后只显示已设例外 + 添加例外的模型搜索框；页面体积与例外数量挂钩，与各提供商的模型目录总数无关。
4. 兼容：旧配置（无 `models` 字段）行为不变；热更新（volatile）下新增的模型路由同提供商路由一样原地生效。

非目标见第 8 节（拒绝清单）。

## 2. 可行性证据（现状核对）

设计前通读本插件与宿主（deepseek-harness v0.4.0-alpha.1 源码）后确认无架构障碍，仅粒度不足：

- 宿主侧 `GenerateOptions` 同时携带必填 `provider: string` 与 `model: string`（llm 包 types.ts）。`llm/stream` waterfall 把完整 options 传给监听器；普通 `stream()` 与 `prepareCall` 路径最终收敛到同一 waterfall；标题等辅助调用同样携带其模型。拦截器对 options 只读不修改（不依赖冻结保证：宿主并非所有路径都冻结 options，llm 包仅在 options 已冻结时才对其投影做 deepFreeze）。
- 本插件拦截器在 `src/index.ts:148-151` 只读 `options.provider` 查路由表，`model` 被丢弃——这是唯一需要扩展的读取点。
- 宿主侧 `listModels(provider)` 存在（llm 包 index.ts:708，返回 `LlmModelInfo[]`，含 `id`/`name`），但未标注 `@Remote`，浏览器端无法直接调用；因此设置页的模型目录必须经本插件服务端转发（第 5 节）。
- 本插件 `src/fetch-router.ts` 用 AsyncLocalStorage 按请求携带 dispatcher 实现 fetch 作用域选择，与查表键无关，可原样复用。
- `src/provider-routes.ts` 的按 URL 共享 dispatcher（`direct` 共享一个 Agent）、懒创建（getter 才建）、退役表优雅 `close()`（`RETIRED_ROUTE_GRACE_MS`，src/index.ts:44）均可复用，只需扩充建表范围。
- 注意：某些适配器的 `listModels` 可能联网发现（如 DeepSeek 适配器转发 `discoverModels`），或在缺凭据时返回空（pi-ai 适配器）；目录只是建议名单，适配器实际接受目录外的模型 id。这决定了 GUI 必须懒加载 + 失败降级为纯手动输入（第 6 节）。

## 3. 配置模型

### 3.1 形状

在提供商条目下增加可选 `models` 字典，键为模型 id，值为与提供商级同形的条目：

```yaml
providers:
  openai:
    mode: proxy
    url: http://127.0.0.1:7890
    models:
      gpt-5-mini: { mode: direct }
      gpt-4.1-mini: { mode: proxy, url: http://127.0.0.1:7891 }
      o3: { mode: system }
```

不采用扁平键 `openai/gpt-5`：模型 id 常含 `/` 与 `.`，分隔符必冲突。嵌套字典无此问题。

### 3.2 类型与 Schema（`src/config.ts`）

- 新增独立类型 `ModelProxyConfig { enabled: boolean; mode: 'proxy'|'direct'|'system'; url: string }`，不要让提供商级类型自引用（会让 Schema 与 TS 类型互相纠缠）。字段与 `ProviderProxyConfig` 相同，Schema 同样给默认值（`enabled` 默认 `true`，`mode` 默认 `proxy`，`url` 默认 `''`），以便手写 YAML 只写 `{ mode: direct }` 也能解析。
- `ProviderProxyConfig` 增加可选字段 `models?: Record<string, ModelProxyConfig>`，Schema 为 `Schema.dict(ModelProxyConfig).default({})`。
- `models` 不得单独加 `.volatile()`：schemastery 的 `validateVolatileSchema` 对 dict 的值类型以 blocked=true 校验，volatile 嵌套在此会抛 ValidationError。热更新靠外层 `providers` 已有的 `.volatile()`，模型层自动跟随，无需在 models 上重复声明。

### 3.3 语义与优先级

路由解析顺序（每个模型请求）：

1. 若该提供商存在启用中的模型例外条目（`enabled !== false`）且键值与请求模型 id 精确相等 → 用模型级路由。
2. 否则若提供商条目启用（`enabled !== false`）→ 用提供商级路由。
3. 否则跟随全局路由（现有逻辑不变）。

锁定以下裁决（含与直觉可能不符处，评审时可推翻）：

- **精确匹配、区分大小写。** 首版不做通配/前缀 pattern。键就是模型 id 全文。
- **模型例外的独立性：提供商级 `enabled: false`（跟随全局）不禁用模型例外。** 例外是更具体的一层，先于提供商级判定；「谁没被例外覆盖才回落到提供商级判断」。
- **模型条目 `enabled: false`（手写 YAML 时）视为无例外**，回落提供商级。GUI 里选「跟随提供商」直接删除条目，不写 `enabled: false`（见 6.2）。
- **模型级 `mode: proxy` 但 url 非法/为空**：该条目不生效并记 issue 日志，请求回落到提供商级路由（不直达全局）。与提供商级非法条目的行为对称：提供商级坏条目回落全局，模型级坏条目回落提供商级。
- `mode: system` 的模型例外与提供商级同理：建表前由既有系统代理解析层把 mode 解析为实际 url（第 4.2 节）。

### 3.4 兼容与降级

- 旧配置没有 `models`：解析为 `{}`，行为与现状完全一致。
- 降级到旧版插件：schemastery 非 strict 解析会保留未知键，故旧插件只是不读 `models`（盘上字段不因解析消失）；真正的丢失发生在用旧版设置页保存配置时（旧 `settingsFrom` 不写 `models`）。提供商级路由不受影响。README 中注明不要混用新旧版本改同一份配置。

## 4. 路由表与拦截

### 4.1 建表（`src/provider-routes.ts`）

`createRouteTable(providers)` 签名不变，内部扩充：

- 在既有提供商循环内追加模型条目循环：跳过 `enabled === false` 的条目；`direct` 与提供商级共享同一 `direct` dispatcher；`proxy`（含已解析的 system）按 url 去重共享 `ProxyAgent`——复用现有 `owned`/`route()` 机制，模型路由与提供商路由同 URL 时就是同一个 dispatcher。
- 路由表键：提供商路由保持键为 provider id；模型路由键为复合键 `provider + '\u0000' + modelId`（导出小工具 `modelRouteKey(provider, model)`）。用 `\u0000` 而非 `/`，避免与含 `/` 的模型 id 冲突；日志输出时拆分复合键还原为 `provider/model` 形式。
- 循环守卫必须重构（不能沿用现首行 `if (!entry.enabled) continue` 的写法）：`entry.enabled === false` 只跳过提供商级路由，不得跳过其后的模型循环（否则违反 3.3「提供商禁用不禁用模型例外」）；模型循环对每个 entry 无条件执行，仅跳过 `model.enabled === false` 的条目；坏模型条目推 issue 后只结束该条目自身处理（continue 模型循环），不得跳过外层循环其余处理。
- `RouteIssue` 增加可选 `model?: string`；坏模型条目推 `{ provider, model, message }`。`src/index.ts` 的日志须按 `issue.model` 分支输出「提供商 X 模型 Y 的代理未生效：…」；无 `model` 的条目保持现有日志格式不变（既有测试正则依赖旧格式）。成功日志遍历（index.ts:91）同样须拆分复合键输出 `provider/model → …`，否则运行日志会出现不可见字符。

### 4.2 系统代理解析（`src/index.ts` reconcile）

现状逻辑（108-119 行）只检查提供商级 `mode === 'system'` 并做一层映射。扩展为：

- 触发检测的条件：任一启用中的提供商级或模型级条目为 `mode === 'system'`。抽一个小判定函数（含模型层），轮询条件（128 行）与 `needsSystem`（客户端侧，见 6.3）同步使用同一口径。
- 触发谓词写死为：`(entry.enabled && entry.mode === 'system') || Object.values(entry.models ?? {}).some(m => m.enabled !== false && m.mode === 'system')`——模型层 system 例外与 `entry.enabled` 无关（否则 3.3 的独立性裁决在 system 形态下失效：禁用提供商 + 启用模型 system 例外时若不触发检测，建表得到空 url 的非法 proxy 条目，整条例外被记 issue 后回落全局）。轮询条件（128 行）与客户端 `needsSystem` 同口径。
- 解析映射递归一层且不限于 `entry.mode === 'system'` 的条目：每个 entry 若提供商级为 `system` 则映射为 `{ mode: 'proxy', url: detected ?? '' }`，其 `models` 子字典逐项把 `mode === 'system'` 映射为 `{ mode: 'proxy', url: detected ?? '', enabled 保留 }`。映射必须新建 entry / models 对象，不得原地修改 volatile 快照条目（原地改会污染配置对象并破坏 `JSON.stringify` 变化键的对比基线）；无 system 条目时可原样返回引用。映射结果包含变换后的 models 后，`JSON.stringify` 的变化键自动覆盖模型层，无需改键生成逻辑。

### 4.3 拦截点（`src/index.ts:148-151`）

options 类型扩为 `{ provider?: string; model?: string }`，查找顺序：

```
model 路由 (provider + model 都存在且复合键命中) → 提供商路由 → next()
```

即：

```ts
const route = options.provider === undefined
  ? undefined
  : (options.model === undefined ? undefined : table.routes.get(modelRouteKey(options.provider, options.model)))
    ?? table.routes.get(options.provider)
```

注意：`options.model` 在正常LLM调用中必填，但拦截器对缺失保持容错（回落提供商级），与现有对 `provider` 缺失的容错风格一致。拦截器对 options 只读不修改（不依赖其是否冻结），复合键拼接与查表均为只读操作。

### 4.4 模型发现的例外（已知局限，写入文档）

「获取可用模型」（宿主 `discoverModels`）的请求里没有模型字段，无法按模型分流，只能继续跟随提供商级路由（本插件现已对 `discoverModels` 打了提供商级补丁保持该行为）。这属于宿主 API 的硬限制，不在本次范围。

## 5. 模型目录端点（设置页下拉的数据来源）

设置页需要某提供商的模型列表，但 `listModels` 未 remotely 暴露。新增本插件服务端同源端点转发到进程内 `llm.listModels`。

### 5.1 形态（复刻 `src/status-route.ts` 的既有模式）

- 路径：`POST /api/dsh-proxy/provider-models`；`auth: 'required'`；准入复用 `isAllowedRequest(req, peer)`（同源校验）；非 POST 返回 405。实现放 `src/status-route.ts`（与状态端点同文件，共享准入逻辑），注册方式仍在 `ctx.inject(['webServer'], …)` 内，不改变现有注入依赖（避免 `llm`/`webServer` 双依赖回归无头场景）。
- 请求体：JSON `{ provider: string }`；非字符串/空/超长（>256 或含控制字符）→ 400；JSON 解析失败 → 400；请求体超过 16KB → 400。
- 访问 `listModels` 的方式：请求时 `const llm = ctx.get('llm')` 再以方法调用形式 `await llm?.listModels(provider)`。不得用 `ctx.llm?.`：在真实 Cordis 作用域内，未声明 inject 的属性访问直接抛错（reflect 代理 get），`?.` 救不了；`ctx.get` 查全局 store、不受 inject 限制。保持方法调用形式以保留接收者（`listModels` 内部使用 `this`）。服务缺失或方法不存在 → 按下条的错误形态返回。`LlmService` 本地接口补 `listModels?: (provider: string) => Promise<readonly { id: string; name: string }[]>`（`name` 与宿主 `LlmModelInfo` 一致为必填）。

### 5.2 响应与错误降级

成功包形沿用状态端点的 `{ ok: true, value }`。错误包形须注意与现状的差异：状态端点现有错误响应是裸 `{ ok: false }` + HTTP 状态码（无 `error` 字段），其客户端 `unwrap()` 直读 `error.message`，对裸包会抛 TypeError（既有 `detect()` 靠先查 HTTP 状态码绕开）。本端点定版：服务端错误（400/403/405/500）一律回 `{ ok: false, error: { message } }`；客户端的 models 请求参照 `detect()` 先查 HTTP 状态码，非 200 即按失败降级（不进入 `unwrap()`）。这意味着本端点不能宣称「与状态端点完全同形」，实现时按此定版。

- 成功：`{ ok: true, value: { models: [{ id, name }] } }`（只透传 id/name，丢弃 modalities 等重字段）。
- `listModels` 抛错（未知提供商、目录非法等）：仍回 HTTP 200，`{ ok: true, value: { models: [], error: '<脱敏后的错误信息>' } }`。脱敏规则：去掉消息中 URL 的凭据部分（复用 redactProxyUrl 一类处理），并截断至 256 字符。区分「目录为空」与「拉取失败」供 GUI 显示不同提示；且失败不缓存（见 6.4）。
- 端点**不**经提供商级路由包裹转发：`router` 在 `llm` 注入作用域内（src/index.ts:147），端点在 `webServer` 作用域，为保持作用域解耦 v1 不跨作用域借用 router。影响面仅限于需要联网发现目录的适配器（如 DeepSeek）其目录请求走全局路由；pi-ai 等目录型适配器为本地数据，无影响。此裁决可由评审推翻（推翻方案是把 router 的获取提升到 `apply()` 顶层统一持有）。

## 6. 设置页（方案 B，镜像已批准样板）

样式基线：现有 `S` 对象（src/client/index.ts:65-84，页面最宽 880、卡片边框/圆角、标题 20px/600、provider 行三列 grid）、`selectCss`（src/client/select.ts，36px 高选择器、浮动菜单、hover/对勾、键盘交互）与强调色变量（src/client/accent.ts，默认橙 `#D97757`）。新增样式一律复用这套变量与类名风格。

### 6.1 提供商行与展开区

- 提供商行 grid 扩为四列：展开按钮（28px，chevron SVG，展开时旋转 180°，`aria-expanded`）+ 名称/id + 模式 Select + 地址/说明格。无任何例外的提供商视觉上与现状一致（仅多一个箭头按钮，因为任何行都可展开去添加例外）。
- 名称后跟「N 个模型例外」徽标（计数为 0 时不显示，与样板一致；文案由现有 i18n 机制按计数选单复数键拼出，如 `${n} ${t(n === 1 ? 'modelException' : 'modelExceptions')}`，避免要求 i18n 支持参数替换），计数取自草稿（包含未保存的编辑，保存/还原后以草稿为准，与现有 dirty 模型一致）。
- 展开区（子面板）：浅灰底（`rgba(127,127,127,.05)`，圆角 md）、左缩进对齐名称列；顶部一行弱提示说明语义（未设例外者跟随提供商、模型 id 精确匹配区分大小写）。展开状态为纯前端状态（`Record<providerId, boolean>`，默认全折叠，不持久化）。
- 卡片头右侧加筛选输入框：按提供商名称 / id / 已设例外模型 id 过滤行（大小写不敏感子串）；折叠中的例外也参与命中（命中判断读当前草稿中的例外）；无命中时显示「没有匹配的提供商」弱提示。筛选文本本身是纯前端状态，不进入草稿/dirty。

### 6.2 例外行

每条例外一行，列结构：模型 id（等宽字体，省略号截断 + title 全文）| 模式 Select | 地址/说明格 | 删除按钮（`×`，aria-label 含模型 id）。

- 模式选项：跟随提供商 / 系统代理 / 使用代理 / 直连（复用现有四选项文案）。选「跟随提供商」即删除该条例外（与样板一致；删除走既有 `edit()`，dirty 标记照常）。
- 地址格：`proxy` 显示 url 输入框（同提供商行）；`system` 显示与提供商行一致的已检测系统代理/未检测到提示（此处跟随真实页口径显示已检测 URL，与样板静态文案不同，系一处已声明偏离）；`direct` 显示弱提示文字「不使用任何代理」。
- 例外按模型 id 排序渲染（确定性顺序；模型多时也易扫读）。
- 「未在当前目录中找到」弱标签：仅当该提供商目录已成功加载且模型 id 不在目录中时显示（提供商改名下架、或手填了目录外 id）；目录未加载/失败时不显示，避免误报。手填目录外 id 是合法用法（适配器接受未列出的模型），标签只是提示不阻断保存。

### 6.3 草稿模型（`src/client/model.ts`）

- `ProviderDraft` 增加 `models: Record<string, ProviderDraft>`（模型级 choice 中 `'global'` 的语义为「跟随提供商」）。`draftFrom` 逐项读 `raw.models`（非对象条目跳过；`enabled === false` → `'global'`；mode 缺省/非法 → `'proxy'`，与提供商级口径一致）。
- `settingsFrom`：模型条目 choice 为 `'global'` 的**不写入**（删除语义；与提供商级不同——提供商级跟随全局时保留禁用条目是为了不丢已填 URL，模型级无此需求，删干净）。提供商条目写入条件扩展：choice 非 global、或保留了 URL、**或 models 非空**时写条目（后者写 `enabled: false` 形态，保证「提供商跟随全局但有模型例外」可保存，见 3.3 的独立性裁决）。
- `validate`：每个模型条目 choice 为 `proxy` 时 `parseProxyUrl` 校验，错误键为 `${providerId}/${modelId}`（provider id 本就不能含 `/`，见 `isProviderId`）。GUI 在对应例外行下方以现有 `S.error` 风格展示，保存按钮在有错误时禁用（既有逻辑自动生效）。
- `needsSystem`（src/client/index.ts:108）：任一模型条目 choice 为 `system` 时也需轮询检测，与 4.2 的触发谓词同口径（模型层不依赖提供商级 choice）。

### 6.4 添加例外（模型下拉）

新增组件 `src/client/model-picker.ts`，镜像既有 `src/client/provider-picker.ts` 的浮动菜单交互（上下键/Enter/Esc/Tab、指针 hover、选中高亮、固定定位菜单）；Home/End 移植自 `src/client/select.ts`（provider-picker 本身没有）。输入框为等宽字体文本框（非 Select，因为需支持自由输入）。与 provider-picker 的一处行为差异：输入框 `onChange` 不做 trim（picker 对输入做 trim，镜像过去会使含空格的输入无法键入）；仅在提交路径上 trim。

- 布局（与样板一致）：模型输入框 | 模式 Select（使用代理/直连/系统代理，默认**直连**）|「添加例外」按钮。模式在添加时即选定；新行生成时以该模式为准（proxy 时 url 先填提供商级 url 占位并回显，方便改；提供商级 url 为空时不预填任何值——与样板硬编码 7890 不同，系已声明偏离，理由是避免把不存在的代理地址写进配置；留空由 `validate` 阻断保存直至用户填写）。
- 目录加载策略：**懒加载**——首次打开下拉（聚焦/点开/方向键）时才向第 5 节端点请求该提供商目录；成功（含空目录）结果缓存于本次打开页面的会话内；加载中菜单显示「正在加载模型目录…」；失败显示「未能加载模型目录，可直接输入模型 id」且不缓存（下次打开重试）。打开页面时**不**预拉任何提供商目录（避免 DeepSeek 类适配器的联网发现拖慢页面或连环失败）。
- 菜单项：模型 id（等宽）+（若有显示名且与 id 不同，附名称）；菜单底部弱提示「共 N 个模型 · 输入关键字缩小范围，也可直接输入完整 id 添加」。子串过滤大小写不敏感；渲染上限取现有菜单的 maxHeight 滚动策略（长目录靠过滤缩小，不全量渲染长列表；菜单内可滚动）。
- 已设过例外的模型在菜单中灰显并标记「已单独设置」，不可选（防重复建行）。
- 提交路径：点「添加例外」按钮，或回车的三分支语义（与样板一致）：菜单有高亮项且高亮项 id 与当前输入文本不精确一致 → 仅把高亮 id 填入输入框（不添加）；高亮项与输入文本精确一致 → 添加该例外；菜单无高亮项 → 按当前输入文本添加。文本 trim 后为空、或与既有例外重复时按钮禁用/回车忽略。目录外的完整 id 直接按文本添加（回车即可），走 6.2 的弱标签提示。
- 添加行仅在展开区内出现；提供商折叠时无添加入口（符合样板）。

### 6.5 i18n

新增文案键须同时补 `zh`/`en`（字典在 `src/client/locales.ts`，`en` 为 `Record<LocaleKey, string>` 编译期强制同步），范围：展开提示语义、模型例外计数名词（单复数两键：`modelException` / `modelExceptions`，英文按计数 `1 exception` / `N exceptions` 选键）、筛选占位与无命中提示、添加例外按钮、跟随提供商、目录加载中/失败/为空提示、已单独设置、未在目录中、删除例外、无模型例外空态、展开/收起的 aria-label。`providersHint` 文案需更新以提及模型例外（两语言同步）。

## 7. 测试计划

既有测试文件：`tests/client-model.test.ts`、`tests/config.test.ts`、`tests/global.test.ts`、`tests/plugin.test.ts`、`tests/proxy-url.test.ts`、`tests/system-proxy.test.ts`，助手 `tests/helpers.ts`。

- `tests/config.test.ts`：`models` 字典解析（只写 mode 时 enabled/url 默认值正确）、非法 mode 的处理、旧配置（无 models）解析不回归。
- 路由表/插件（`tests/plugin.test.ts`，必要时新增 `tests/provider-routes.test.ts`）：
  - 提供商 proxy + 某模型 direct：该模型请求不经假代理；同提供商另一模型经代理（用 helpers 的本地假代理/假上游断言命中情况）。
  - 提供商 direct + 某模型 proxy（不同端口）：仅该模型命中对应代理。
  - 模型 system：解析层生效后命中系统代理地址。
  - 模型条目 url 非法：回落提供商路由（而非全局）且产生日志 issue。
  - 提供商 `enabled: false` + 启用中的模型例外：例外仍生效。
  - 同 URL 的提供商路由与模型路由共用同一 dispatcher 实例。
  - 兼容：helpers 的 `ctx.stream` 选项类型扩为 `{ provider: string; model?: string }`，既有用例不传 model 仍全过。
- `tests/client-model.test.ts`：`draftFrom`/`settingsFrom` 往返含 models；「跟随提供商」模型条目不写回；提供商 global + 非空 models 能保存；恶意/畸形 models 数据（非对象值、mode 非法）容错；`validate` 模型 proxy url 错误键。
- 新增 `tests/models-route.test.ts`：handler 的同源准入（异源 403）、非 POST 405、成功包形、请求体校验 400、`listModels` 抛错回 `{ models: [], error }`、服务缺失 `listModels` 的错误形态。handler 准入以传入 peer + 同源头模拟（复用 status-route 既有测试手法，如无则按 `isAllowedRequest` 的 peer 分支构造）。
- 模型级 volatile 热更新用例：在既有提供商级 volatile 用例之外单列一例——运行期 patch 掉/新增某模型例外后，下一请求即按新路由走（走 index.ts reconcile 的 generation 守卫路径，提供商级用例不覆盖此路径）。
- 收尾验证（README 既有命令）：`npm run typecheck`、`npm test`、`npm run build`（重新生成 lib/ 与 client/ 并提交）。另需本地 dsh 手工核查一次设置页：展开、目录下拉（有凭据的提供商拉到列表——此条同时是 5.1 `ctx.get('llm')` 真实 Cordis 作用域的唯一验证点，`tests/helpers.ts` 的 fake inject 不分作用域、测不出该问题，必须实机确认）、回车三分支、方向键/Home/End、已单独设置灰显、手填目录外 id、筛选、保存后 `cordis.patch.yml` 形状、热更新下一请求即按新路由走。GUI 组件无 jsdom/testing 基建，picker 行为以上述手工清单覆盖。

## 8. 拒绝清单（已否决方案与重访条件）

| 被否决方案 | 否决原因 | 重访条件 |
|---|---|---|
| A. 全量展开列表（展开即列出该提供商全部模型逐行选择） | 聚合网关上百模型铺满页面；开页要为每个提供商拉目录（可能联网发现/可能失败） | 从不——目录规模只会增长 |
| C. 独立扁平例外总表（跨提供商一区列表） | 编辑时看不到所在提供商的默认路由，容易设错相对关系 | 例外数量常态超过提供商数量时 |
| 扁平配置键 `provider/model` | 模型 id 含 `/`、`.`，分隔符冲突且难校验 | 从不 |
| 通配/前缀 pattern 匹配（如 `gpt-5-*`） | 首版精确匹配已覆盖主要诉求；pattern 语义（大小写、优先级冲突）未定义 | 出现明确的批量同类模型例外需求且能定清匹配语义时 |
| 多选批量添加例外 | 逐个添加已够用（例外通常个位数）；多选菜单交互成本高 | 实际使用中批量添加成为痛点时 |
| `discoverModels` 按模型路由 | 宿主请求无模型字段，技术不可达 | 宿主 API 增加模型维度时 |
| 模型目录端点经提供商路由转发 | 跨作用域借用 router，与 v1 解耦目标冲突 | 发现目录拉取在全局路由下实际不可用时 |

## 9. 文档更新（随实现一起，两语言同步）

- `README.md` / `README.zh.md`：「工作原理/How it works」补一段模型级例外；配置字段表新增 `providers.<id>.models.<modelId>.enabled/mode/url` 三行；配置示例补一个模型例外条目；「限制」补两条：精确匹配区分大小写、模型发现仅跟随提供商级路由；注明新旧版本配置互读的降级行为（3.4）。
- 已批准样板文件（根目录 `mockup-model-exceptions.*`）在实现时删除，不入库、不随包发布。
- `agentworkrecords/` 按项目惯例在完成后补一篇工作记录（引用本文档）。

## 10. 验收标准

1. 配置中给某提供商的某模型设 `mode: direct` 后，该模型请求直连、同提供商其他模型仍走提供商代理（以假代理测试断言）。
2. 设置页可展开任一提供商、搜索选择或手填模型 id 添加例外、修改/删除例外、筛选定位，保存后刷新页面例外仍在且徽标计数正确。
3. 模型目录拉取失败/为空时设置页仍可手填并保存；打开页面本身不触发任何目录拉取。
4. 旧配置（无 `models`）在新版本下行为与现状一致；全部既有测试通过。
5. `npm run typecheck`、`npm test`、`npm run build` 通过且 lib/client 已重新生成提交。
