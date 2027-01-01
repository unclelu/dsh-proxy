# @copylee/dsh-proxy 全面审计报告

- 审计日期：2027-01-01
- 审计基线：HEAD a603e05（2026-12-29，chore: refresh devDependencies to dsh 0.4.1-alpha.1 baseline），包版本 0.4.10
- 审计环境：Node v26.13.1、npm 11.20.0、Windows，本地 node_modules 由 pnpm 安装（.pnpm 布局）
- 审计范围：项目结构完整性、常规审计（功能、安全、依赖、兼容性、可维护性）、缺陷排查
- 说明：本报告为一次性核查快照，只记录证据与结论，不含代码修复；修复顺序建议见文末路线图。
- 修订记录：2027-01-01 经独立子代理复核后修订——原 13 项 BUG 无一被证伪；本修订将 BUG-02、BUG-04 由 P2 降为 P3、更正 locale 键数（47 改为 64）与 §6 dev 漏洞的安装树归属（实为 npm 锁树而非 pnpm 树）、明确 package-lock.json 的时间口径，并新增 BUG-14（engines.dsh semver 陷阱）。BUG-03 经宿主 Cordis 源码确证由疑似升级为确证，BUG-12 补充保存阻断陷阱。

## 验证结果汇总

| 检查项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | npm run typecheck | 通过（零输出） |
| 单元/集成测试 | npm test | 8 个文件、58 项全部通过 |
| 构建与漂移 | npm run build + git diff -- lib client | 通过，构建产物与已提交版本逐字节一致，无漂移 |
| npm 同步校验 | npm ci --dry-run（临时目录） | 失败：EUSAGE，7 处 Invalid + 1 处 Missing（详见 BUG-01） |
| 依赖安全审计 | npm audit（官方 registry） | npm lock 树：undici 高危（BUG-01）及 dev 侧 5 项；pnpm 树（发布所用）：零漏洞（独立评审复测） |
| 包内容 | npm pack --dry-run | 11 个文件，115.7 kB（未压缩），最小化良好 |
| 残留标记扫描 | grep TODO/FIXME/console/skip | src/ 内零命中 |

## 结论摘要

插件本体（后端路由、客户端设置页）质量良好：58 项测试全绿、构建产物可复现、凭据脱敏与端点鉴权设计扎实。本轮共记录 1 项 P1、1 项 P2、12 项 P3 及 2 项文档问题（BUG-02、BUG-04 经独立复核由 P2 降为 P3，另新增 BUG-14），其中唯一阻断级问题在工程结构层而非业务代码：package-lock.json 停留在 0.4.7 时期，与 0.4.10 的 package.json 不同步，导致 CI 与发布流程的 npm ci 在当前 HEAD 上必然失败，且锁定的 undici 8.11.2 正落在高危版本区间。

| 级别 | 数量 | 编号 |
|---|---|---|
| P1 | 1 | BUG-01 |
| P2 | 1 | BUG-03 |
| P3 | 12 | BUG-02、BUG-04 至 BUG-14（BUG-10、BUG-14 未证实，BUG-13 部分成立，BUG-12 为设计歧义） |
| 文档 | 2 | DOC-01、DOC-02 |
| 结构观察项 | 5 | S-01 至 S-05 |

---

## 第一部分：结构完整性审计

### 1. 仓库结构与文件归属

共 56 个跟踪文件。根目录分工清晰：src/ 后端 9 模块 + src/client/ 客户端 8 模块、tests/ 8 个测试文件 + helpers/setup、assets/ 图标与两张截图、locale/ 包级 locale 元数据、lib/ 与 client/ 为已提交的构建产物。无 AGENTS.md / CLAUDE.md / CONTRIBUTING 等贡献者规则文件，新人契约仅靠 README 的 Develop 一节。

- 构建产物入库策略是自洽的：README 声明构建产物入库、CI 在 build 后用 git diff --exit-code -- lib client 守门，本次实测产物无漂移、守门有效。但 main/types 指向已提交的 lib/，意味着任何忘记 build 的提交都会被 CI 拦下——策略可接受，成本是每次改源码必须双提交。
- 双锁文件并存且已漂移（BUG-01）：package-lock.json（77656 B，git 最后提交为 2026-11-21 的 67642d5、属 0.4.7 时期，本地文件 mtime 为 2026-12-18）与 pnpm-lock.yaml（2026-12-29 随 a603e05 更新）同时受跟踪，CI 只用 npm 一侧，本地实际用 pnpm，导致漂移长期无人察觉。
- docs/ 未跟踪（S-01）：docs/superpowers/specs/ 与 plans/（2026-12-26 模型级例外设计与实施计划，合计约 91 KB）现仅存在于本地工作区（git status 显示未跟踪），同时设计文档引用的 mockup-model-exceptions.html 已按文档约定删除。归档不一致：同期的 agentworkrecords/ 工作记录却已跟踪。建议二选一并统一：要么提交 docs/（并更新对 mockup 的引用说明），要么将设计稿移入 agentworkrecords 体系。
- .superpowers/ 依赖嵌套 .gitignore（S-02）：根 .gitignore 仅有 node_modules 等三项；.superpowers/sdd/ 的忽略靠其自带 .gitignore（内容为星号通配）维持，目录内现存 20 个 agent 草稿文件。若该嵌套文件被误删，全部草稿入仓。建议根 .gitignore 显式加入 .superpowers/。
- .codegraph/.gitignore 单文件入仓（S-03）：工具目录仅跟踪忽略规则本身，属正常惯例；但根 .gitignore 未声明该目录，依赖嵌套规则防线，与 S-02 同类。
- 截图不在发布包内（S-04，未证实）：screenshots.json 引用 assets/settings-network-proxy 两张 png（仓库内存在），但 files 字段与 npm pack --dry-run 实测均不含 png 与 screenshots.json。若 marketplace 从 npm tarball 取图，截图将失效；若从 GitHub 仓库取图则无碍。本次无法在离线环境确证 marketplace 的取值方式，列为观察项。README 正文图片引用同为相对路径，GitHub 页面渲染正常。

### 2. 包配置完整性

- 导出面完好：exports 的根入口、./client、./locale/*.json、./package.json 与 main/types 指向的文件全部真实存在（脚本逐一核验）；dsh.bundle.patch 指向 cordis.patch.yml 存在；icon 指向 assets/icon.svg 存在；LICENSE 与 package.json 的 MIT 一致。
- tarball 最小化良好：npm pack --dry-run 共 11 个文件——LICENSE、双 README、icon、client.js、cordis.patch.yml、lib 两件、locale 两件、package.json。无源码、无测试、无多余文件。
- engines 与运行矩阵互相矛盾（BUG-02）：engines.node 为 ^24.22.3 或 >=26.13.1，但 CI 矩阵为 Node 22 与 24，publish 用 Node 24 且不带小版本约束（靠 setup-node 取最新 24.x 恰好满足下限），tsdown 的 lib 目标为 node22。实际在测的 Node 22 是未声明支持的版本，Node 24.0 至 24.22 区间的用户则在声明外运行。要么放宽 engines 至 >=22（与 tsdown target 一致），要么把 CI 矩阵收敛到 24 与 26。另注意 engines.dsh 与 0.4.1-alpha 基线之间的 semver 陷阱（BUG-14）。
- devDependencies 锁定 dsh 0.4.1-alpha.1 基线（cordis 4.3.1-alpha.1、dsh-http-proxy 0.4.1-alpha.1、schemastery 3.21.1-alpha.1），而 peerDependencies 为 cordis ^4.2.1（不含预发布版语义）、dsh-http-proxy >=0.1.3-0、schemastery ^3.20.1。本地安装的 alpha 版严格说不满足 peer 范围，靠开发依赖覆盖才装上；运行时宿主提供稳定版 4.x 时可满足。属信息项，建议 peer 范围与基线策略在 README 中说明。
- public 类型退化（S-05）：lib/index.d.ts 中 Config 与 ProviderProxyConfig 退化为 any（递归 Schema 的 dts 生成限制），export type Config = ReturnType<typeof Config> 随之亦为 any。插件消费方（宿主）不受影响，但公开 API 的类型安全名存实亡。若将来有 TS 消费方会踩坑，建议手动补声明或拆分类型定义。
- scripts 仅 build/typecheck/test 三条，无 lint、无 prepack 钩子。发布前不自动构建校验，靠 publish.yml 的手工步骤（npm ci、typecheck、test、build、diff 守门）兜底，与 CI 同构，这部分流程是完整的。
- 双 locale 体系（信息项）：locale/*.json 仅含包级 meta（title/description，各 1 个键，双语对称）；设置页文案在 src/client/locales.ts 的 zh/en 对象中（各 64 键，经核对对称，独立评审复测确认）。两套并存是宿主机制要求，但贡献者容易误改一侧，建议在 locales.ts 头注释中点明分工（现状注释仅写 Settings page copy）。

### 3. CI 与发布流程

- ci.yml：Node 22/24 矩阵（与 engines 矛盾，见 BUG-02），npm ci + typecheck + test + build 漂移守门，步骤完整；但 npm ci 在当前 HEAD 上必失败（BUG-01），工作流实际处于红灯状态。
- publish.yml：Trusted Publishing（OIDC，无 NPM_TOKEN），tag 与 package.json 版本一致性校验、已发布则跳过、预发布版打 next dist-tag、并发组防重复，设计完备；同样依赖 npm ci，故当前亦被 BUG-01 阻断。本地无 git tag 记录，无法核对最近一次发布是否为 tag 触发。

---

## 第二部分：常规审计

### 4. 功能正确性（核实通过项）

- 三级路由优先级（模型例外 > 提供商级 > 全局 > 启动环境）与文档声明一致；proxy 模式统一复用全局 URL、url 字段确已作废兼容（config.ts:52,58 的 Schema 描述与 index.ts:105-123 的 resolveGlobalProxyUrls 互相印证）。
- volatile 热更新链路完整：Settings 保存到 loader/volatile-update 到 snapshot 重建路由表，旧表延迟 10 分钟关闭（RETIRED_ROUTE_GRACE_MS），在途流不被掐断（BUG-03 是其卸载角落的泄漏）。
- fetch 路由器引用计数 + Symbol.for 跨副本共享状态，重复加载不叠加包装（fetch-router.ts:51-77,129-149），设计正确。
- 客户端 draftFrom/settingsFrom 对存量与畸形数据的容错（非对象条目跳过、未知 mode 回落 proxy、disabled 模型例外在保存时归一化删除，语义等价于无例外）均有对应测试覆盖。

### 5. 安全审计

- 凭据脱敏全面：parseProxyUrl 报错不含凭据（proxy-url.ts:29-37）；redactProxyUrl/redactUrlCredentials 用于日志与状态端点（status-route.ts:50）；provider-models 的异常回包经 redactUrlCredentials 并截断 256 字符（status-route.ts:116），测试覆盖了未编码艾特符号密码不泄漏的边界（proxy-url.test.ts）。
- 本地端点防护齐全：两端点均为 POST-only、auth required、no-store；isLocalRequest 校验回环远端地址 + Host 主机名 + 同源，并拒绝 sec-fetch-site 为 cross-site；有 peer 时走同源校验（依赖宿主在 auth required 后才传入 peer 的契约，代码注释在 status-route.ts:25-31 已明确该假设——假设本身无法在本仓库内验证，列入未验证项）；provider-models 另有 16 KB 体限、provider id 长度与控制字符校验。
- 明文凭据存储为已知行为：全局/proxy URL 含密码时存于 profile 的 cordis.patch.yml，且全局 URL 会经宿主包进入子进程环境（README:114 已声明）。这是宿主代理生态的既有取舍而非本插件引入的新风险，但审计上予以记录：共享 profile 或把 patch 文件入仓等于泄漏代理凭据。插件的 undici 回退路径不更新子进程环境，反而在凭据面暴露更少，但 web_fetch 路由会缺失，口径见 §7。
- SOCKS 拒绝提示明确引导改用 HTTP 端口，无静默降级。
- 无 eval / Function / 动态代码执行面；fetch-router 对 globalThis.fetch 的替换有 descriptor 还原与「全局函数已被他人替换则不强拆」的守卫（fetch-router.ts:141-143）。

### 6. 依赖安全审计

本地镜像源（npmmirror）不支持 audit 接口，改用官方 registry 复核，结论按安装树区分：

- 生产依赖（pnpm 树）干净：插件直依赖 undici ^8.14.1，实际安装 8.14.1，不在 8 条已知高危公告的影响区间（8.0.0 至 8.12.1）内。
- 生产依赖（npm lock 树）高危（BUG-01 的一部分）：package-lock.json 锁定 undici 8.11.2，npm audit --omit=dev 按此树报 1 项 high（8 条 GHSA：EventSource 内存 DoS、SRI 绕过、重定向缓存投毒、TLS 校验绕过、解压拦截器未捕获异常等）。消费者按 package.json 新鲜安装时取 >=8.14.1 不受影响，但任何按 lock 安装的环节（CI、publish、审计）都在用受影响版本。
- dev 依赖 5 项（按 npm lock 树审计所得，不随包发布，仅污染开发机）：vite 8.3.1 的 critical 系列（launch-editor 命令注入等 7 条 GHSA）、@vitest/mocker 2 条 moderate、source-map-js 1 条 high。口径更正（独立评审复测）：发布所用的 pnpm 树中 vite 为 8.4.5，对 pnpm-lock.yaml 跑官方源审计为零漏洞；上述 5 项纯属已漂移的 npm 锁树的产物，BUG-01 修复（重新生成锁文件）后即自然消失，风险定级低。若不修锁，则建议 npm audit fix 或随 vitest 升级一并处理；本插件不运行 vite dev server，实际暴露面限于本地。
- npm outdated 显示：cordis/schemastery 的 Wanted 为 alpha 增量版（与 0.4.1 基线对齐在途），tsdown 有 0.23.13 补丁可升；undici 无更新。均属信息项。

### 7. 兼容性

- peerDependencies 中 dsh-http-proxy 为 optional：宿主缺该包时回落 undici EnvHttpProxyAgent（global.ts:49-62,125-127）。回落路径只换全局 dispatcher，不更新 web_fetch 的 proxyRouteFor 答案与子进程代理环境，与 README:103「behave exactly as upstream」的表述存在口径差（见未验证项第 4 条）。宿主较新版本均自带该包，实际触发概率低。
- 客户端为 ModuleLoader CJS 包，构建 target es2022 + banner 注入，CI 已验证产物可复现；tsdown 构建对 CJS 打印了一次 platform 警告（browser 被忽略），产物头经核查为标准 ModuleLoader 包装，无实际影响。
- Node 版本矩阵问题见 BUG-02；插件声明 dsh ^0.4.0-rc.1 与 peer 基线 0.4.1-alpha 的 dev 对齐关系见 §2 信息项。

---

## 第三部分：缺陷清单

### BUG-01（P1）package-lock 与 package.json 不同步，npm ci 在当前 HEAD 必然失败

- 位置：package-lock.json vs package.json；发现于结构审计，机检复现。
- 证据：lock 根依赖为 undici ^8.11.2、锁定 8.11.2；package.json 为 ^8.14.1。在临时目录仅复制两文件执行 npm ci --dry-run，npm 报 EUSAGE：cordis 4.0.4、dsh-http-proxy 0.1.7-rc.2、schemastery 3.18.4、@types/react 18.3.31、react 18.3.1、undici 8.11.2、cosmokit 1.8.5 共 7 项 Invalid，undici@8.12.4 Missing。
- 影响：ci.yml 与 publish.yml 的 npm ci 步骤全部失败，CI 红灯、tag 发布中断；且按此 lock 审计时 undici 8.11.2 命中 8 条高危 GHSA。根因是 a603e05 刷新了 devDependencies（package.json + pnpm-lock）但未再生成 package-lock.json，该文件最后一次提交为 0.4.7 时期的 67642d5。
- 建议：二选一并落到流程上——(a) 删除 package-lock.json、CI 改 pnpm（配合既有 pnpm-workspace.yaml），或 (b) 每次改依赖后双锁同更，并在 CI 第一步加锁一致性校验。推荐 (b) 成本最低：立刻用 npm install --package-lock-only 重新生成并提交。

### BUG-02（P3，独立评审后由 P2 降级）engines、CI 矩阵与构建目标三者互斥

- 位置：package.json engines、.github/workflows/ci.yml、tsdown.config.ts。
- 证据：engines.node 为 ^24.22.3 或 >=26.13.1；CI 矩阵为 22 与 24；tsdown lib target 为 node22。CI 实际在未声明支持的 Node 22 上跑绿测试，给出错误的安全感；Node 24.22 以下的真实用户则在声明外。独立复核以 semver 实测：22.20.0 与 24.0.0 均不满足 engines、24.22.3 与 26.13.1 满足——事实无误，但属声明不一致、无实际运行故障，故由 P2 降为 P3。
- 建议：以代码实际最低要求为准统一：若 Node 22 可用（fetch-router 注释甚至专门处理了 Node 22 内置 undici 偏旧的问题，说明 22 是受支持目标），则放宽 engines 为 >=22.0.0 并保留 CI 的 22；否则删矩阵中的 22、target 改 node24。

### BUG-03（P2）插件卸载时退役路由表泄漏，dispatcher 永不关闭

- 位置：src/index.ts:153-161,197-199。
- 证据：每次路由表替换，旧表 previous 仅登记一个 10 分钟后的 setTimeout 关闭；effect 清理时对 retired 集合只 clearTimeout（197-198 行），随后只关闭当前 table（199 行）。若插件在 10 分钟内被卸载或重载，所有已退役但未到期关闭的表其 undici ProxyAgent/Agent 永不 close，连接池与 socket 悬挂至进程退出。重载场景下更会与新实例并存泄漏。独立复核经宿主 Cordis 源码确证（fiber.ts:492-504 的注释、808-813 处 await disposables、149-151 处 runDisposable）：宿主确会执行并等待本插件的 async 清理函数，泄漏由疑似升级为确证；触发仅需替换后 10 分钟内卸载或重载、且旧表已实例化 dispatcher（provider-routes.ts:49 的 getter）。
- 影响：进程内资源泄漏，重复重载累积；功能上无可见错误，属隐蔽型缺陷。
- 建议：retired 集合改为保存 timer 与 table 的配对，清理时清定时器并对未关闭者调用 close()（allSettled 后与当前表一并等待）。

### BUG-04（P3，独立评审后由 P2 降级）系统代理未检出时每 30 秒重复告警刷屏

- 位置：src/global.ts:104-110、src/index.ts:191。
- 证据：轮询每 30 秒调用 global.apply；reconcile 在 system 模式检测为空时先无条件 warn（106 行），之后才做 key 去重（110 行）。key 为 undefined 时去重命中也已在 warn 之后，日志每 30 秒一条「未检测到可用的系统 HTTP(S) 代理」直至代理出现。
- 影响：日志噪声与告警疲劳；同理手动模式填错 URL 时 key 始终未设置，重复 apply 也会重复告警（但手动模式不轮询，仅设置页频繁保存时触发）。独立评审探针复测：未检出时 apply 三次告警三次、手动无效 URL 两次告警两次，行为属实；定性为纯日志噪声，故由 P2 降为 P3。
- 建议：将去重键计算前移（以 system 且未检出作为一个状态键），或在 warn 前判断状态未变化则跳过。

### BUG-05（P3，已实测）状态端点对 detect 异常无兜底

- 位置：src/status-route.ts:49-50。
- 证据：handler 中 await detect() 与 new URL(system.url) 均无 try/catch。用注入的抛错 detect 调用 handler，探针结果为 handler 直接 reject（THREW: boom），不返回约定的错误包。生产路径 detectSystemProxy 实际几乎不抛（runCommand 吞错、候选逐个 parse 兜底），故定级 P3；但一旦宿主端注入实现或未来改版，端点会以未处理拒绝收尾。
- 建议：与 providerModelsRoute 一致地包一层 try/catch，返回 500 错误包；system.url 二次解析改为直接信任 detect 的返回值或同样兜底。

### BUG-06（P3）routedFetch 重打包 Request 时丢失若干标准字段

- 位置：src/fetch-router.ts:89-96。
- 证据：当 input 为全局 Request 时仅携带 method/headers/signal/redirect/body，未携带 cache、credentials、mode、integrity、keepalive、referrer/referrerPolicy、priority 等。适配器若用带 credentials include 的 Request 发起模型内嵌请求，路由后会静默丢失该语义。
- 影响：常见模型调用（POST + JSON body + headers）不受影响；冷门字段才踩坑。现有测试覆盖了 Request POST body 正常路径（plugin.test.ts）。
- 建议：补齐字段透传，或在注释中声明已知限制。

### BUG-07（P3）dirtyRef 在渲染期赋值（React 反模式）

- 位置：src/client/index.ts:137-138。
- 证据：dirtyRef.current = dirty 写在组件函数体内（渲染期），React 并发渲染下可能为未提交渲染写入 ref，subscribe 回调（147 行）读到与已提交 UI 不一致的 dirty 值，理论上会把外部变更误判为可覆盖草稿或反之。
- 建议：改在 edit、保存、放弃路径中显式写 ref，或用 useEffect 同步（在副作用提交后赋值）。

### BUG-08（P3）ProviderPicker 输入框每键 trim

- 位置：src/client/provider-picker.ts:64。
- 证据：onChange 时以 e.target.value.trim() 回写受控输入。粘贴带首尾空格反而友好，但逐字输入时空格立即被吃、光标可能跳动；含内部空格的名字无法输入（provider id 本身不含空格，故定级低）。
- 建议：受控值保留原文，过滤时再 trim；或仅在 blur 时修剪。

### BUG-09（P3）accent 的 DOMContentLoaded 监听在卸载时未移除

- 位置：src/client/accent.ts:67-72。
- 证据：document.body 为 null 时注册 once 的 DOMContentLoaded paint；返回的 dispose 仅移除 EVENT 与 storage 两个监听（71-72 行）。若插件在 body 就绪前卸载，监听悬挂到 DOMContentLoaded 触发后自行消亡（once 兜底），实际泄漏窗口极短，故定级最低。
- 建议：dispose 中补 removeEventListener（once 监听可安全移除）。

### BUG-10（P3，未证实）isProviderId 仅允许小写字母开头

- 位置：src/client/model.ts:160-162，正则为小写字母数字开头加 0 至 63 个小写字母数字加点下划线连字符。
- 证据：大写开头的自定义 Provider ID（如用户在 Models 页自建的名称）在「添加提供商」按钮处被永久禁用（client/index.ts 的 disabled 条件）。是否与真实宿主的 Provider ID 规则冲突无法在本仓库验证（宿主规则不在此仓），若宿主允许大写则为真实缺陷。
- 建议：在真实 dsh 上核对宿主的 id 校验规则后对齐正则。

### BUG-11（P3）系统代理解析的两处边界粗糙点

- 位置：src/system-proxy.ts:19-20,43。
- 证据：(a) Windows ProxyServer 拆分后键名大小写敏感，出现 HTTPS 大写写法的注册表值时 https/http 均不命中；(b) macOS 无端口字段时 HTTPS 代理默认 80 端口（正常 scutil 输出总带端口，仅理论触发）。
- 建议：拆分时键统一转小写；macOS 按 kind 选默认端口（HTTPS 443）。

### BUG-12（P3，设计歧义）global 关闭时 proxy 条目仍借道全局 URL

- 位置：src/global.ts（keyOf 以 enabled 为准）与 src/index.ts:173,181（resolveGlobalProxyUrls 无条件取 global.url），配合 src/client/model.ts 的 validate（enabled 为 false 时 proxy 条目仍镜像全局 URL 错误，测试 client-model.test.ts 已锁定该语义）。
- 事实：全局层关但 URL 已填时，选「使用代理」的提供商或模型仍会经该 URL 出网——两端实现一致、非代码 bug，但与直觉相反，README 未说明。建议：要么在设置页文案点明，要么服务端在 global.enabled 为 false 时让 proxy 条目回落直连。二者择一并补文档。补充（独立评审）：该镜像错误还会阻断保存本身——全局关且 URL 为空、任一提供商或模型为 proxy 模式时，设置页 save() 见非空错误直接返回（client/index.ts:204）且保存按钮禁用（408-409），用户无法保存任何修改，只能先填全局 URL 或逐条改模式。

### BUG-13（P3，部分成立，现实近乎不可达）全局安装抛错时部分安装无法回滚

- 位置：src/global.ts:125-140。
- 证据：若 loadHostHttpProxy 成功而 installProxyFromEnvironment 在已部分安装后抛错，this.dispose 仍为 undefined，异常冒泡至 index.ts:183-185 的 catch 仅记日志，宿主包的半成品安装无人回收。行为取决于宿主包实现，本仓无法确证。独立复核宿主实现确认非原子属实（其 install 路径先发布 env 再构造 dispatcher，中途抛错不走 restoreEnv），但现实可抛点仅动态 import 与 Agent 构造、且本插件此前已 parseProxyUrl 校验，触发近乎不可达；保留为投机性 P3 或降为观察项。
- 建议：宿主包契约确认后，若其 install 非原子，考虑在 catch 中尝试以空环境再装一次来复位。

### BUG-14（P3，未证实影响，独立评审新增）engines.dsh 的 semver 范围排除 0.4.1-alpha 宿主

- 位置：package.json 的 engines.dsh 为 ^0.4.0-rc.1。
- 证据（独立评审 semver 实测）：satisfies(0.4.1-alpha.1, ^0.4.0-rc.1) 为 false——严格 semver 下 0.4.1-alpha.x 不被该范围接受（仅 0.4.0-* 元组与正式版通过）。而本插件恰以 0.4.1-alpha.1 为当前开发基线（HEAD a603e05 的提交主题即对齐该基线），二者自相矛盾：若宿主实际运行 0.4.1-alpha 系，dsh-m 的兼容预检将拦截安装。
- 影响：取决于宿主实际版本线（本仓无法确证宿主发行节奏）；若宿主已发布 0.4.1 正式版则无影响。
- 建议：向宿主版本线核实后，将 engines.dsh 放宽为覆盖 0.4.1-alpha 基线的范围，或随基线同步声明。

### DOC-01（P3）config.ts 接口注释过期

- 位置：src/config.ts:22,30 称 proxy 经 url 发送，与已更新的 Schema 描述（51-52、57-58 行「复用全局代理；url 不再使用」）及实际行为矛盾。建议同步措辞。

### DOC-02（P3）README 多处与现状不符（以英文版行号计，中文版同类问题对应段落同存）

1. README.md:39「Tick Enabled」——现 UI 为 Off/System/Manual 三态选择器，无 Enabled 勾选框（src/client/index.ts 全局区）。
2. README.md:40 提供商可选模式只列 Follow global / Use proxy / Direct，漏 System（正文 46 行有提及提供商可自选 system，自相矛盾）。
3. README.md:92 providers 的 enabled 称 false 即 follow global，但未提模型例外在提供商禁用时仍生效（plugin.test.ts 有锁定测试），易误导排障。
4. README.md:93 providers 的 mode 只列 proxy/direct，漏 system（96 行模型 mode 则三项齐全）。

---

## 已排除的疑点（审计中验证为非问题）

- fetch-router.ts:94 的三元展开写法：经探针实际运行 Request POST 路径正常，JS 文法上 SpreadElement 吃整个条件表达式，解析无误，非 bug。
- init.body 覆盖 Request body 时残留的 duplex half：探针以 undici fetch 实测 duplex 与字符串 body 组合返回 200，undici 忽略该组合，无害。
- isLocalRequest 对 IPv6 Host 的名单：探针确认 Node 的 URL.hostname 对带方括号的 IPv6 返回带方括号形态，与 status-route.ts:20 的名单一致，匹配正确。
- keyOf 不包含 mode：system 模式在 keyOf 之前已把解析出的 URL 写入 config（global.ts:107），同 URL 换模式不重装是正确优化。
- discoverModels 补丁的恢复守卫（index.ts:243，仅当当前值仍是本补丁才还原）与多插件叠加场景相容。

## 测试覆盖评估

- 现有 58 项全部通过，覆盖：路由分发（全局/提供商/模型三级、直连、系统模式独立路由、凭据透传）、volatile 热更新、Config 默认值与拒绝非法 mode、URL 解析与脱敏、状态/模型端点鉴权与体校验、系统代理三平台解析、客户端纯模型层转换。
- 主要缺口：(1) fetch-router.ts 无专测文件，wrap 的 return/throw 迭代器路径、双 owner 引用计数、Request 字段透传无直接用例（靠 plugin.test.ts 间接覆盖主路径）；(2) 客户端组件（index/select/pickers/accent）无 DOM 级测试，仅纯函数 model.ts 有测，渲染期 ref、trim 等问题皆因此漏网；(3) BUG-03/04 的卸载与去重路径无用例；(4) 未配置 coverage，无量化基线；(5) 无 lint 脚本跑道（typescript 全量检查已覆盖类型面）。建议补 fetch-router 专测与至少一个 jsdom 组件冒烟。
- tests/setup.ts 对开发机代理环境变量的处理（清 env + NO_PROXY 设为星号双保险）是难得的好实践，但与 BUG-01 的锁漂移叠加后，请留意 CI 修复后 Node 22 矩阵是否存在平台差异，本轮无法在该环境复现 CI。

## 未验证项与审计限制

1. 真实 dsh GUI 实机核查未做：2026-12-26 工作记录已注明手工 GUI 核查延期，尤其 ctx.get(llm) 在真实 Cordis 作用域的调用、模型目录端点在有凭据提供商下能否拉到列表，本审计仅以 fakeContext 单测旁证，未能替代；BUG-10 的宿主 id 规则同属此类。
2. status 端点的 peer 假设（宿主 auth required 后传入已认证 peer）无法在本仓验证；若宿主对未认证请求也传入 peer 对象，LAN 准入语义将被削弱。
3. README.md:115「遥测走 Node http 模块直连」属上游行为声明，本仓无对应代码可核。
4. dsh-http-proxy 缺失时的回落口径（§7）以代码注释为准，README 未记载回落路径存在。
5. 审计环境为 Node 26 + pnpm 树；CI 的 Node 22/24 + npm 树组合受 BUG-01 阻断无法跑通，结论以临时目录 npm ci 实测为准。
6. 本轮为静态审计 + 本地机检，未对插件做网络层对抗测试（伪造 Origin/Host 的端到端验证由单测覆盖了判定逻辑）。

## 修复路线图（建议顺序）

1. BUG-01：重新生成 package-lock.json 并提交（或删锁改 pnpm），随后跑一次完整 CI 验证链路。预计数分钟，恢复发布通道，并同时消除 §6 所述 npm 锁树 dev 侧 5 项假阳性。
2. BUG-02、BUG-14：统一 engines.node 与 CI 矩阵、tsdown target 的表述，并核实宿主版本线后放宽 engines.dsh 以覆盖 0.4.1-alpha 基线。
3. BUG-03、BUG-04：各数行修复 + 各补一个回归用例（卸载关闭退役表、未检出状态不重告警）。
4. BUG-05、BUG-06：端点兜底、Request 字段透传补齐或显式声明。
5. DOC-01、DOC-02、BUG-12：文档与注释同步，顺带决定 disabled 语义的最终口径。
6. S-01、S-02：docs/ 归档决策落盘，根 .gitignore 补 .superpowers/。
7. BUG-07 至 BUG-11、BUG-13：低优先随手修；BUG-10 待真实宿主规则核对。
8. S-04、S-05：确认 marketplace 截图来源；评估 d.ts 的 any 是否修或显式接受。

## 附录：关键命令复现

- npm run typecheck：通过
- npm test：8 files / 58 tests passed
- npm run build 后 git diff -- lib client：空（无漂移）
- 临时目录 npm ci --dry-run：EUSAGE（BUG-01 证据）
- npm audit（官方 registry）：dev 侧 vite critical 等 5 项；--omit=dev 在 npm lock 树下报 undici high（8.11.2）
- npm pack --dry-run：11 files，35.7 kB tarball
- 状态端点探针：注入抛错 detect，handler 直接 reject（BUG-05 证据）
- undici duplex 探针：200（已排除疑点）

基线提交：a603e05。本报告落档于 docs/，与 README 的 Develop 章节互链。