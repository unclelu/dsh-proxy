# dsh-proxy 结构性修复实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 按已批准设计对 dsh-proxy 做一次性结构性重构，根除审计 14 项 BUG、2 项文档问题与 5 项观察项的六类根因，并以 CI 门禁防复发。

**Architecture:** 顺序 G1（版本单一事实源）→ G6（清单与公开类型）→ G2（DisposableStack）→ Node24 spike 门 → G3（semantics 真值表 + reconcile 状态机）→ G4（原生 Request + 端点框架 + 宿主 dispatcher 池）→ G5（Schema 文档同源与迁移桥落盘）。每组独立可验证、独立提交；组间仅以 semantics 与 DisposableStack 接口衔接。

**Tech Stack:** TypeScript（ESM）、pnpm 11.28.5、Node ^24.22.3 || >=26.13.1、vitest、tsdown、oxlint、@vitest/coverage-v8、semver（devDependency）。

**Spec:** docs/superpowers/specs/2027-01-01-structural-refactor-design.md（执行者须同时阅读本计划与该设计）

## Global Constraints

- engines.node 保持 ^24.22.3 || >=26.13.1；CI 矩阵 [24, 26]，setup-node 版本分别取 ^24.22.3 与 26；tsdown lib target 改 node24。
- packageManager 钉 pnpm@11.28.5；删除 package-lock.json，pnpm 为唯一锁；CI 与 publish 安装步一律 pnpm install --frozen-lockfile。
- engines.dsh 改为 ^0.4.0-rc.1 || ^0.4.1-alpha.1；版本判定一律使用 {includePrerelease: true} 镜像宿主语义。
- publish 本体保留 npm publish（Trusted Publishing 的 OIDC 与 provenance 不变）；仅安装步与 cache 切换（cache: pnpm，pnpm/action-setup@v5 置于 setup-node 之前）。
- 版本升至 0.5.0。规范模式四态：follow-global、global-url、direct、system。
- global.url 保留不可删（手动模式真实地址）；删除 provider/model.url（规范值层）。
- 迁移桥仅保留一版：Schema 保留废弃枚举 proxy 与字段 enabled，semantics 按旧义解释（proxy → global-url；enabled 为 false → follow-global），设置页保存只写规范值。
- 退役路由表延迟关闭保留 10 分钟，但定时器与表配对登记入栈；system-proxy TTL 30 秒与 tick 对齐；tick 以内容键短路（不用引用相等）。
- coverage 行下限 80%，include src/**、exclude src/client/**；oxlint 规则集取宿主仓 .oxlintrc 保守子集，不引入额外钩子依赖。
- 本机仅有 Node 26：Node 24 腿的一切验证以 CI 为准，本地结论不得冒充 24 腿通过。

## Review Focus

- 旧 patch 文件含 mode=proxy 或 enabled=false 直接被 0.5.0 加载：合理预期是按旧义解释、不翻转语义、不抛错——Task 5（semantics 归一化测试）与 Task 7（保存只写规范值测试）钉住。
- 宿主包缺失（optional peer 未安装）：合理预期是全路由直连且只告警一次，而非加载崩溃——Task 5 host-missing 行钉住。
- 全局安装中途抛错：合理预期是进程代理环境恢复到 install 前快照、不留半成品——Task 5 补偿用例钉住。
- Node 24 腿 spike 不绿：合理预期是保留包自带 undici 回退分支，而不是删依赖后全量失败——Task 4 门禁与回退分支钉住。
- 同一代理 URL 并发首访、provider id 大小写混入：合理预期是只建一个连接池、精确匹配不串话——Task 6 并发用例与 Task 7 ID 用例钉住。

---

### Task 1: G1 版本单一事实源（pnpm-only、engines.dsh、check-versions 门禁）

**Files:**
- Delete: `package-lock.json`
- Create: `scripts/check-versions.mjs`
- Modify: `package.json`（packageManager、engines.dsh、devDependencies 加 semver）、`tsdown.config.ts`（target node24）、`.github/workflows/ci.yml`、`.github/workflows/publish.yml`

**Interfaces:**
- Produces: `node scripts/check-versions.mjs` 退出码 0/非 0，供后续全部任务的 CI 门禁复用。
- Consumes: 宿主判定语义 `{includePrerelease: true}`（已亲验 plugin-compatibility.ts:52）。

- [ ] **Step 1: 写失败证据**——在未改动的仓库运行 `node scripts/check-versions.mjs`（脚本尚不存在，必然失败）；同时记录现行三项不一致：package-lock.json 存在、engines.dsh 按 strict semver 排除 0.4.1-alpha.1、tsdown target 为 node22。
- [ ] **Step 2: 实现 check-versions.mjs**，断言四项：① devDependencies 中 @deepseek-ai/cordis、@deepseek-ai/dsh-http-proxy 版本满足各自 peerDependencies 范围（semver.satisfies，{includePrerelease: true}）且满足 engines.dsh；② CI 矩阵每个 Node 版本满足 engines.node 且 tsdown target 等于允许最低主版本（24）；③ packageManager 字段存在且 package-lock.json 不存在；④（弱校验，仅告警）读取 node_modules/@deepseek-ai/dsh-http-proxy/src/policy.ts 的 LOOPBACK_NO_PROXY 与插件池常量（src/provider-routes.ts 现有回环名单搬至常量）比对。semver 以 devDependency 引入（现行插件无直依赖，勿用宿主 node_modules 路径）。
- [ ] **Step 3: 改清单与 CI**——package.json 加 packageManager: pnpm@11.28.5，engines.dsh 改 ^0.4.0-rc.1 || ^0.4.1-alpha.1；删除 package-lock.json；tsdown.config.ts target 改 node24；ci.yml 改 pnpm/action-setup 加 setup-node 矩阵 [24, 26]（版本取 ^24.22.3 与 26）加 pnpm install --frozen-lockfile，并把 check-versions 设为必跑步骤；publish.yml 把 pnpm/action-setup@v5 移到 setup-node 之前、cache 改 pnpm、安装步改 pnpm --frozen-lockfile，npm publish 本体不动。
- [ ] **Step 4: 运行验证**——`pnpm install --frozen-lockfile` 成功；`node scripts/check-versions.mjs` 退出 0；`pnpm typecheck && pnpm test` 仍全绿（存量 58 项不回退）。本地 Node 24 腿不可验，注释注明以 CI 为准。
- [ ] **Step 5: Commit**——`git add -A && git commit -m "refactor: G1 版本单一事实源（pnpm-only + check-versions 门禁）"`。

### Task 2: G6 打包清单校验、公开类型显式化与仓库卫生

**Files:**
- Create: `scripts/check-manifest.mjs`、`src/types.ts`
- Modify: `package.json`（files 纳入两张截图 png、prepack 脚本）、`src/config.ts`（仅保留 Schema 并以 satisfies 约束）、`src/index.ts`（公开导出改走 types.ts）、`.gitignore`（加 .superpowers/ 与 .codegraph/）
- Test: `tests/config.test.ts`（追加类型面断言）

**Interfaces:**
- Produces: `node scripts/check-manifest.mjs` 退出码；`src/types.ts` 导出 `GlobalConfig`、`ProviderConfig`、`ModelException`、`Config` 四个显式接口，lib/index.d.ts 中 Config 不再退化为 any。
- Consumes: Task 1 的 pnpm 工具链与 prepack 挂点。

- [ ] **Step 1: 写失败测试**——在 tests/config.test.ts 追加类型断言：Config 携带 global/providers 字段且可被 satisfies 约束（以类型层断言表达）；运行 `pnpm build && rg -n "type Config = any" lib/index.d.ts`，当前必然命中（S-05 复现）。
- [ ] **Step 2: 实现 types.ts 与 check-manifest.mjs**——types.ts 以显式接口表达递归模型例外结构（不依赖 Schema 推导）；config.ts 删除接口定义仅留 Schema 并写 `satisfies` 约束（约束不成立即类型错误）；check-manifest.mjs 断言：exports 与 files 指向文件存在、screenshots.json 引用的两张 png 在 tarball files 内（package.json 的 files 数组补入）、locale/*.json 双语键集相等、assets/icon.svg 与 cordis.patch.yml 存在；.gitignore 显式加入 .superpowers/ 与 .codegraph/；git 跟踪 docs/ 目录（设计与审计落点，S-01）。
- [ ] **Step 3: 运行验证**——`node scripts/check-manifest.mjs` 退出 0；`pnpm build` 后 `rg -n "type Config = any" lib/index.d.ts` 无命中；`pnpm typecheck && pnpm test` 全绿；`git status --short` 中 docs/ 不再整目录未跟踪。
- [ ] **Step 4: Commit**——`git add -A && git commit -m "refactor: G6 清单校验与公开类型显式化"`。

### Task 3: G2 DisposableStack 资源生命周期统一登记

**Files:**
- Create: `src/disposable-stack.ts`、`tests/disposable-stack.test.ts`
- Modify: `src/index.ts`（路由表现行版与退役版、轮询定时器、dispatcher 池、全局安装 disposer 全部登记入栈）、`src/client/accent.ts`（DOMContentLoaded once 监听入客户端侧栈，含 dispose 移除）
- Test: `tests/plugin.test.ts`（追加 BUG-03 退役表卸载回归：卸载后退役表条目与 10 分钟定时器被强制关闭）

**Interfaces:**
- Produces: `DisposableStack` 类：`register(dispose: () => void | Promise<void>): void`、`dispose(): Promise<void>`（逆序释放、allSettled 全清、重复释放幂等）。后续 Task 5、Task 6 一律经此登记。
- Consumes: 现行 index.ts 的轮询与退役表清理点（197 行附近只 clearTimeout 不清退役表为待修点）。

- [ ] **Step 1: 写失败测试**——tests/disposable-stack.test.ts 三用例：逆序释放；重复 dispose 幂等（只执行一次）；单个 dispose 抛错不阻断其余且最终仍全部执行。tests/plugin.test.ts 追加 BUG-03 用例：插件卸载后退役路由表为空、未到期定时器已清。
- [ ] **Step 2: 运行测试确认失败**——`pnpm vitest run tests/disposable-stack.test.ts tests/plugin.test.ts`（新用例失败、存量项不回退）。
- [ ] **Step 3: 实现 DisposableStack 并接线**——极简实现（数组登记 + 逆序 allSettled + disposed 标志幂等）；index.ts 把现行版路由表、退役版表（定时器与表配对登记，栈释放强制关闭）、30 秒轮询定时器、全局安装 disposer 统一登记；accent.ts 的 DOMContentLoaded 监听登记入客户端栈并在 dispose 中 removeEventListener（BUG-09）。
- [ ] **Step 4: 运行测试确认通过**——`pnpm typecheck && pnpm test` 全绿。
- [ ] **Step 5: Commit**——`git add -A && git commit -m "refactor: G2 DisposableStack 统一资源生命周期"`。

### Task 4: Node24 spike 门（删 undici 依赖的前置条件与回退分支）

**Files:**
- Create: `tests/spike-node24-dispatcher.test.ts`
- Modify: `.github/workflows/ci.yml`（24 腿执行该测试并设为必过；已在 Task 1 建矩阵，此处仅加必过断言说明）

**Interfaces:**
- Consumes: 宿主签名（已亲验）：`createRouteDispatcher(env: EnvLookup, options?: DispatcherOptions): Promise<Dispatcher>`（http-proxy install.ts:341，自 index 导出）；`installProxyFromEnvironment(env, report, options?): Promise<() => Promise<void>>`（:319）。
- Produces: 结论记录（通过/回退）写入执行记录提交信息；Task 6 据此选择删依赖或走回退分支。

- [ ] **Step 1: 写三断言集成测试**——hermetic 回环：本地起 HTTP 靶服务器与本地策略代理端点，分别以 env 构造 dispatcher 并经其 fetch 靶 URL：① 直连断言（无代理 env）200；② 策略代理断言（设 HTTP_PROXY 指向本地代理）经代理命中；③ 回环绕行断言（NO_PROXY 含回环名单）直连绕过。env 键使用大写 HTTP_PROXY/HTTPS_PROXY/NO_PROXY 并附 LOOPBACK 名单。
- [ ] **Step 2: 本机 Node 26 运行**——`pnpm vitest run tests/spike-node24-dispatcher.test.ts` 必须全绿（仅证 Node 26 腿）；结果在本任务提交信息中如实记录「Node 24 腿待 CI」。
- [ ] **Step 3: CI 24 腿门禁**——确认 ci.yml 的 24 腿执行该测试且失败即红；在 CI 实际跑绿之前，**禁止**执行 Task 6 中「从 dependencies 移除 undici」一步。CI 24 腿红则走回退分支（保留包自带 undici fetch 运行时、仅切换池实现），并把回退结论写入计划执行记录。
- [ ] **Step 4: Commit**——测试文件与 CI 必过说明一并提交：`git add -A && git commit -m "test: Node24 dispatcher spike 三断言门禁（24 腿以 CI 为准）"`。

### Task 5: G3 semantics 真值表、reconcile 状态机、系统检测归一化与 TTL

**Files:**
- Create: `src/semantics.ts`、`src/global-controller.ts`、`tests/semantics.test.ts`
- Modify: `src/index.ts`（单次 snapshot + 内容键短路 + volatile 绕过短路）、`src/system-proxy.ts`（TTL 30 秒缓存共享、Windows 注册表键名小写归一化）、`src/client/model.ts`（validate 改调共享 semantics）
- Delete: `src/global.ts`（回退实现删除，职责由 global-controller 承接）
- Test: `tests/global.test.ts`（按真值表重写期望）、`tests/system-proxy.test.ts`（追加 TTL 与大小写键用例）

**Interfaces:**
- Produces: `semantics.ts` 纯函数组（签名定版，后续任务只调不改）：`normalizeLegacyProvider(raw: unknown): ProviderConfig`（旧义归一：proxy → global-url、enabled 为 false → follow-global）；`resolveEntryRoute(entry, globalState, systemInfo): { kind: "direct" } | { kind: "proxy"; url: string }`；`computeDesiredGlobalState(snapshot, systemInfo, hostAvailable): { key: string; want: GlobalWant }`；`validateParticipation(globalState): "effective" | "hint" | "silent"`。
- Produces: `global-controller.ts` 的 `transition(desired): Promise<void>`——键相同直接返回（告警绝不先于去重），键变化才执行安装/卸载/告警；异常态进入只告警一次、离开复位；安装前快照进程代理环境名集合（http/https/no_proxy 双大小写），catch 时恢复 process.env（BUG-13 确定性补偿，禁止空环境再装）。
- Produces: system-proxy 检测结果 TTL 30 秒缓存，状态端点与轮询共享同一缓存入口。

- [ ] **Step 1: 写真值表失败测试**——tests/semantics.test.ts 表驱动：六态（off、system 未检出、system 已检出、manual 合法、manual 非法、host 缺失）× 条目四模式（follow-global、global-url、direct、system）逐格断言 resolveEntryRoute 结果与 validateParticipation 口径，期望值逐字抄设计 G3 真值表（含「提示」格只产生提示不阻断保存）；模型例外行按其自身模式套同列；normalizeLegacyProvider 两条映射各一例。tests/global.test.ts 追加警告去重用例：同键 transition 连调两次只告警一次（BUG-04）。
- [ ] **Step 2: 运行测试确认失败**——`pnpm vitest run tests/semantics.test.ts tests/global.test.ts`（新用例失败）。
- [ ] **Step 3: 实现 semantics.ts 与 global-controller.ts 并接线**——semantics 为无副作用纯函数且可被 client 以相对路径引用同一模块文本；index.ts tick 改为只构建一次 snapshot 并以内容键（global 模式+url+noProxy 串+providers 键集）短路，volatile 事件路径绕过短路；system-proxy.ts 加 TTL 缓存且 Windows 读取时键名统一小写后查找（BUG-11）；删除 global.ts 回退分支（host-missing 全直连由状态机承接）。
- [ ] **Step 4: 运行测试确认通过**——`pnpm typecheck && pnpm test` 全绿（含既有全球用例按新期望更新后通过）；system-proxy 新增 TTL 命中不重复 spawn 与大写键未覆盖用例通过。
- [ ] **Step 5: Commit**——`git add -A && git commit -m "refactor: G3 semantics 真值表与 reconcile 状态机
### Task 6: G4 原生 Request 透传、端点框架与宿主 dispatcher 池切换

**Files:**
- Create: `src/endpoint.ts`、`src/dispatcher-pool.ts`、`tests/fetch-router.test.ts`（若不存在则新建专测，原 global.test 中相关项迁入）、`tests/endpoint.test.ts`
- Modify: `src/fetch-router.ts`、`src/status-route.ts`、`src/models-route.ts`（瘦身为声明式配置加处理体）、`src/provider-routes.ts`（删自研 Agent/ProxyAgent 构造，改经池获取）
- Delete: `src/undici.ts`；package.json 的 undici dependencies 项（仅当 Task 4 的 CI 24 腿已绿；否则保留运行时并按回退分支执行）

**Interfaces:**
- Produces: `endpoint.ts` 的 `createEndpoint(options: { auth: boolean; bodyLimit?: number; handler: (ctx) => Promise<unknown> })`——鉴权前置、体限、统一 try/catch 错误包与脱敏截断；注入函数抛错统一转 500 错误包（BUG-05 根除）。status-route 对 provider id 的宽松校验（<=256）在此明示为独立口径。
- Produces: `dispatcher-pool.ts` 的 `get(url: string): Promise<Dispatcher>`——Promise 入缓存防并发重复创建（调度命中 O(1) Map 查表）；创建失败不缓存拒绝结果（防毒丸），回落直连并节流告警；退役延迟关闭登记入 DisposableStack（Task 3）。池构造 env：HTTP_PROXY/HTTPS_PROXY 指向目标 URL、大写 NO_PROXY 附池专用回环常量。
- Consumes: Task 4 的 spike 结论与 host createRouteDispatcher 签名；Task 3 的 DisposableStack 登记口。

- [ ] **Step 1: 写失败测试**——fetch-router 专测：构造带 credentials/keepalive/cache/mode/referrer 等字段的 Request 经 routedFetch，断言透传后字段逐一不变（BUG-06）；双 owner 引用计数；wrap 抛错路径；卸载还原。endpoint 测试：注入 detect 抛错 handler，断言返回错误包而非 reject（BUG-05 复现此同时证伪现行行为）。池测试：同一 URL 并发 get 只创建一个 dispatcher；首次创建 reject 后再次 get 可成功（不缓存毒丸）。
- [ ] **Step 2: 运行测试确认失败**——`pnpm vitest run tests/fetch-router.test.ts tests/endpoint.test.ts`（新用例失败）。
- [ ] **Step 3: 实现三件套并切换**——fetch-router 重打包改为 `new Request(input, init)` 原生构造，删手抄字段表与过时 Node22 注释所依据的自带 undici fetch 路径（回退分支下保留运行时 fetch 入口，仅删注释漂移）；endpoint.ts 落地框架，status 与 models 两端点只声明差异；dispatcher-pool 经宿主 createRouteDispatcher 建池，provider-routes 改经池获取，删 src/undici.ts；spike 24 腿已绿才删 package.json 的 undici 依赖，否则在计划执行记录注明回退分支生效。
- [ ] **Step 4: 运行测试确认通过**——`pnpm typecheck && pnpm test` 全绿；`rg -n undici src package.json` 仅剩回退分支声明或无命中（二选一，与 spike 结论一致）。
- [ ] **Step 5: Commit**——`git add -A && git commit -m "refactor: G4 原生 Request 与宿主 dispatcher 池、端点框架"`。

### Task 7: G5 Schema 文档同源、配置迁移落盘与 Provider ID 放宽

**Files:**
- Create: `scripts/gen-config-reference.mjs`、`docs/config-reference.md`（生成物）
- Modify: `src/config.ts`（Schema：删 provider/model.url 规范值；保留废弃 proxy 枚举与 enabled 字段并在描述中文末尾标「已废弃」）、`src/client/model.ts`（保存只写规范值、Provider ID 新校验、dirtyRef 改事件路径赋值）、`README.md`、`README.zh.md`（配置章节改链接生成文档 + 迁移叙述）
- Test: `tests/config.test.ts`、`tests/client-model.test.ts`（追加规范值写入与 ID 用例）、jsdom 冒烟（全局关闭可保存 BUG-12、dirtyRef BUG-07）

**Interfaces:**
- Produces: `scripts/gen-config-reference.mjs`——从 config.ts 的 Schema 描述生成 docs/config-reference.md；CI 重跑后 git diff 为空即同源。
- Consumes: Task 5 的 normalizeLegacyProvider 与 validateParticipation（客户端保存与校验共用）；Task 2 的 types.ts 接口（生成流程与接口注释核对一致）。

- [ ] **Step 1: 先 spike 后写失败测试**——spike：验证 Schemastery Schema 元数据可程序化读取（描述与枚举）；不可行则按设计退化路径（枚举与字段清单脚本提取 + 人工叙述）并在脚本头部注明。失败测试：client-model 保存断言写出文件不含 proxy/enabled/url 冗余键且 mode 为规范四态之一；Provider ID 用例：允许大小写、拒绝空白与控制字符、长度 1 至 64、去空白后校验；全局关闭时 global-url 条目可保存（BUG-12 回归）。
- [ ] **Step 2: 运行测试确认失败**——`pnpm vitest run tests/config.test.ts tests/client-model.test.ts`（新用例失败）。
- [ ] **Step 3: 实现并生成文档**——config.ts 按上述定版收敛 Schema（接口注释同步清理，消除 22/30 行过期注释，双语以 Schema 描述为准）；client 保存路径经 normalizeLegacyProvider 归一后只写规范值；gen 脚本产出 docs/config-reference.md；双 README 删过期表述（Tick Enabled 旧 UI、提供商模式漏 System、enabled=false 未提模型例外、mode 漏 system 四处）改为链接生成文档，迁移说明写入（旧 proxy 与 enabled 由迁移桥归一、全局关闭时 global-url 按直连、恢复说明指明降级读新值抛 ValidationError）。
- [ ] **Step 4: 运行测试与生成校验**——`pnpm typecheck && pnpm test` 全绿；重跑生成脚本后 `git diff --stat docs/config-reference.md` 为空。
- [ ] **Step 5: Commit**——`git add -A && git commit -m "refactor: G5 Schema 单一事实源与文档同源生成"`。

### Task 8: §7 验证门禁总表、coverage/lint 接入与 0.5.0 发布收尾

**Files:**
- Create: `.oxlintrc.json`（保守子集）
- Modify: `package.json`（version 0.5.0、scripts 加 lint/test:coverage、devDependencies 加 @vitest/coverage-v8 与 oxlint）、`vitest.config.ts`（coverage include/exclude 与 80% 下限）、`.github/workflows/ci.yml`（lint + coverage + 全部脚本门禁必跑）

**Interfaces:**
- Produces: §7 门禁总表全部命令可一键复跑的最终状态；0.5.0 版本号供 publish 流程校验。
- Consumes: Task 1 的 check-versions、Task 2 的 check-manifest、Task 7 的生成脚本。

- [ ] **Step 1: 写失败门禁**——先跑 `pnpm lint` 与 `pnpm test:coverage`（脚本尚不存在必然失败），记录退出码。
- [ ] **Step 2: 接入 coverage 与 lint**——@vitest/coverage-v8 版本与 vitest 对齐；配置 include ["src/**"]、exclude ["src/client/**"]、lines 下限 80 纳入 CI；oxlint 规则集取宿主仓 .oxlintrc 保守子集，不引入 lefthook。
- [ ] **Step 3: 版本与说明书**——package.json version 升 0.5.0；README 发布说明写明：engines.dsh 上界语义（<0.5.0 收紧）、单向迁移代价（降级读 global-url 抛 ValidationError）、Node 24 腿以 CI 为准。
- [ ] **Step 4: 一次跑通全部门禁并贴证据**——依次执行并记录输出：`pnpm typecheck`；`pnpm test`（含新增专测全绿 + coverage >=80）；`node scripts/check-versions.mjs`；`pnpm build` 后 `git diff --exit-code -- lib client`；重跑生成脚本后 `git diff --exit-code docs/config-reference.md`；`node scripts/check-manifest.mjs`加 `npm pack --dry-run` 清单核对；`pnpm lint`。任一红灯回对应任务修复，不得跳过。
- [ ] **Step 5: Commit**——`git add -A && git commit -m "chore: 0.5.0 发布收尾（coverage/lint 门禁与版本）"`。

## 执行顺序与回滚粒度

- 提交顺序即任务顺序：Task 1 至 8 逐个独立提交；组间接口（semantics 函数签名、DisposableStack 登记口）变更须整组回退重做。
- Task 4 的 CI 24 腿结论决定 Task 6 是否删 undici 依赖；结论未定时 Task 6 只做池切换不删依赖。
- 全部完成后的最终状态以 Task 8 Step 4 的门禁输出为验收证据，不以「测试通过」口头结论代替。"`。

