# dsh-proxy 结构性修复设计（一次性大重构）

- 日期：2027-01-01
- 基线：插件 HEAD a603e05（@copylee/dsh-proxy@0.4.10）；宿主源码 deepseek-harness-v0.4.1-alpha.1
- 输入：docs/audit-2027-01-01-dsh-proxy.md（经独立复核修订版：P1x1、P2x1、P3x12、DOCx2、Sx5）
- 约束：一次性大重构，不考虑历史包袱（允许配置破坏性变更，但存量配置语义须经一版迁移桥，见 D6）；决策按工程结构与性能优先。
- 修订记录：2027-01-01 经独立评审并由 lead 逐项核实后修订（P1-P5 重大项全部采纳，P6-P16 次要项随计划落实；事实更正：fetch-router 无 Node 22 分支代码仅有注释、corepack 本机不可用、宿主 semver 判定使用 includePrerelease）。
- 状态：设计稿，待用户批准后转入 writing-plans 生成实施计划。

## 1. 根因归类（为什么不是逐项打补丁）

审计 14 项 BUG、2 项文档问题、5 项观察项可归并为 6 类结构根因。逐项修补只消除症状；本设计每类根因只落一个结构机制，并配 CI 门禁，防止同类问题在任意位置复发。

| 根因组 | 结构机制 | 消除的发现 |
|---|---|---|
| G1 依赖与版本多源 | 单一事实源 + 版本门禁脚本 | BUG-01、BUG-02、BUG-14、§6 假阳性 |
| G2 资源生命周期不对称 | DisposableStack 统一登记 | BUG-03、BUG-09、BUG-13 |
| G3 全局代理启停语义分散 | reconcile 状态机 + 共享 semantics + 系统检测归一化 | BUG-04、BUG-12、BUG-11 |
| G4 请求路径手抄契约 | 原生 Request 语义 + 宿主 dispatcher 工厂 | BUG-06、双语义回落 |
| G5 配置与文档双源漂移 | Schema 单一事实源生成参考文档 | DOC-01、DOC-02、BUG-10 |
| G6 仓库卫生与发布校验缺位 | 清单校验脚本 + 公开类型显式化 | S-01、S-02、S-03、S-04、S-05 |

## 2. 关键决策（工程与性能优先，附基线证据）

### D1 包管理统一为 pnpm-only

- 证据：宿主仓根 package.json 声明 packageManager 为 pnpm@11.28.5，CI 使用 pnpm/action-setup 加 frozen-lockfile；本插件仓库已有 pnpm-workspace.yaml 与最新 pnpm-lock.yaml，package-lock.json 才是漂移源（BUG-01）。
- 决策：删除 package-lock.json；package.json 增加 packageManager 字段钉住 pnpm 版本（与宿主同钉或同大版本）；CI 与 publish 统一为 pnpm install --frozen-lockfile。版本对齐不依赖 corepack（本机 Node 26 实测其命令不存在），CI 用 pnpm/action-setup 读取 packageManager 字段自动钉版。publish.yml 须把 pnpm/action-setup@v5 置于 setup-node 之前并改 cache: pnpm（现行 cache: npm 依赖 package-lock.json，删锁后该步会失败）；publish 本体保留 npm publish（Trusted Publishing 的 OIDC 与 provenance 行为按现行 publish.yml:13,61 不变），仅安装步切换。
- 工程收益：单一锁文件根除双锁漂移类问题（BUG-01 整类）。性能收益：pnpm 内容寻址 store 使 CI 安装更快、磁盘占用更低。
- 备选（双锁同步）被否：保留两个事实源等于保留漂移面，门禁只能事后拦截不能根除。

### D2 Node 下限与宿主一致：^24.22.3 或 >=26.13.1

- 证据：宿主根 engines.node 即该范围，宿主 CI 的 PRIMARY_NODE_VERSION 为 ^24.22.3；插件运行于宿主进程内，宿主无法启动的 Node 版本上插件也没有运行面。tsdown target node22 与 engines 下限冲突（tsdown.config.ts:13）；fetch-router 头注释提及 Node 22 内置 undici 偏旧（fetch-router.ts:12-14），但经核实全文无 Node 22 分支代码，仅注释与包自带 undici 依赖本身。
- 决策：engines.node 不变；CI 矩阵改为 [24, 26]（setup-node 的 node-version 分别取 ^24.22.3 与 26，与宿主同写法）；tsdown lib target 改 node24；删除 fetch-router 里过时注释所依据的包自带 undici fetch 路径（改走运行时全局 fetch，以 D5 的 Node24 spike 为准）。
- 工程收益：版本声明收敛为一个来源（宿主），CI 只测真实支持面。性能收益：Node 24 内置 undici 更新、全局 fetch 原生路径完整，删除手写兼容分支。

### D3 engines.dsh 覆盖实际基线

- 证据：BUG-14——engines.dsh 的 ^0.4.0-rc.1 按严格 semver 排除 0.4.1-alpha.1，而插件正是以 0.4.1-alpha.1 为开发基线（宿主 plugin-compat 工作流另以 declarations 对比保障类型兼容）。但须注明：宿主安装判定使用 {includePrerelease: true}（app-boot 的 plugin-compatibility.ts:52），现行范围实际通过，故 BUG-14 的实际影响未证实；保留本决策的理由是与严格 semver 工具（如 npm/pnpm 的 peer 校验）对齐，避免在其他工具链下误报。
- 决策：engines.dsh 改为可覆盖当前基线及后续正式版的范围（形如 ^0.4.0-rc.1 || ^0.4.1-alpha.1），并由 G1 门禁断言开发基线版本满足该范围，杜绝再次脱节；范围上界（<0.5.0 的收紧语义）须在发布说明中言明。

### D4 全局安装只走宿主包，删除 undici 回退双语义

- 证据：宿主 @deepseek-ai/dsh-http-proxy@0.4.1-alpha.1 提供 installProxyFromEnvironment(env, report, options) 返回 disposer（install.ts:319）、createRouteDispatcher(env, options)（install.ts:341）、proxyRouteFor 与策略匹配；插件现有的 EnvHttpProxyAgent 回退只换 dispatcher 而不更新 web_fetch 路由与子进程环境，与上游语义不一致（审计 §7）。
- 决策：全局安装唯一路径为宿主包；宿主包缺失时全路由进入显式 host-missing 态——全局层不安装、按域池的宿主工厂同样不可用（createRouteDispatcher 与全局安装同在宿主包内），故全部请求直连并只告警一次（状态机内建状态，见 G3 真值表）。池 get 失败时不缓存拒绝结果、回落直连并节流告警，防 Promise 毒丸。peerDependencies 中 dsh-http-proxy 保留 optional。
- 收益：删除一整条分叉语义路径（global.ts 回退分支与 undici.ts 垫片），全局与按域路由策略匹配同源（均出自宿主 resolveProxyPolicy），行为可预期。

### D5 按域 dispatcher 改用宿主工厂，删除插件直依赖 undici

- 决策：per-URL dispatcher 由宿主 createRouteDispatcher 以 env 构造，池内缓存 Promise，首次创建异步、命中后即返回已决 Promise；插件删除自研 Agent 与 ProxyAgent 构造、删除 undici.ts 的 createRequire 垫片、从 dependencies 移除 undici（宿主包与其版本随宿主基线走）。
- 工程收益：连接池与策略匹配和宿主完全同源（含 NO_PROXY、回环规则），插件代码面减少约一个模块面。性能收益：按 URL 共享连接池的既有优化保留（Promise 缓存），且 undici 版本由宿主统一审计，不再出现插件侧版本落后区间（BUG-01 的 undici 高危即源于插件自带依赖）。
- 前置门：删除 undici 直依赖须以 Node 24 腿 hermetic 回环集成测试全绿为条件（直连、策略代理、回环绕行三断言；本机仅有 Node 26 环境，Node 24 互通性无现存证据，只能在 CI 的 24 腿验证）；spike 失败则保留包自带 undici fetch 运行时、仅切换池实现，该回退分支须写进实施计划。
- 注意：宿主 index 未导出 LOOPBACK_NO_PROXY，而池构造 env 的 NO_PROXY 需要回环名单，故插件保留一份池专用常量；G1 门禁④改为读取随包发布的 node_modules/@deepseek-ai/dsh-http-proxy/src/policy.ts 与该常量比对，不一致仅告警（见 G1）。

### D6 配置模式简化（无历史包袱的破坏性变更，版本升至 0.5.0）

- 删除 provider/model 的 url 兼容字段（config.ts:52,58 自述不再使用）；global.url 保留，它是手动模式的真实地址（config.ts:14,45），不可删。
- 删除 provider.enabled 的规范值（它与模式语义重叠，是 BUG-12 困惑的来源之一），但一版内 Schema 保留废弃字段做迁移桥：规范四态为 follow-global、global-url、direct、system。迁移桥定版（方案 i 与 ii 混合）：一版内保留废弃枚举值 proxy 与 enabled 字段，semantics 按旧义解释——旧 proxy 映射为 global-url（保留用代理地址的原意图，且新规范名 global-url 与旧名永不撞义）、enabled 为 false 时整体映射为 follow-global；设置页保存只写规范值，一版后删除废弃值与字段。禁止仅以 README 文字映射代替代码归一化（亲验：未知字段会被 Schema 保留不清、旧 proxy 值在新 union 里合法，会静默翻转语义；新枚举值对旧 union 则直接抛错）。模型例外在提供商层为跟随全局时仍独立生效（既有测试锁定行为保留），在文档中明确。
- 全局语义以 G3 真值表为唯一定义：global 为 off 时 global-url 条目按直连生效并给提示；任何代理 URL 错误都不再镜像为保存错误阻断保存（仅提示，非法 URL 由路由层跳过），BUG-12 根治。该语义由 G3 的共享 semantics 单点定义，服务端与客户端共用同一纯函数。

### D7 稳态零轮询开销：事件驱动重建 + 系统代理 TTL 缓存

- 证据：现行 30 秒轮询每 tick 构建两次 snapshot（index.ts:191），system 模式下每 tick spawn 注册表查询或 scutil 进程（system-proxy.ts），且状态端点每次都会重新触发检测。
- 决策：volatile 变更事件仍是路由表重建的主触发（不变）；保留 30 秒 tick 仅作系统代理兜底探测，且每 tick 只构建一次 snapshot，并以内容键短路（global 模式与 url 与 noProxy 串加 providers 键集；snapshot() 每次新建对象，引用比较恒假，故不用引用相等；volatile 事件路径绕过短路保证即时生效）；TTL 30 秒意味着状态端点看到的系统代理结果最旧 30 秒，须在端点说明中言明；system-proxy 检测结果带 TTL 缓存（30 秒，与 tick 对齐），状态端点与轮询共享该缓存；非 system 模式稳态下 tick 零进程创建、零重复构建。
- 性能收益：稳态 CPU 与进程创建开销降至近零；状态端点响应不再触发子进程（缓存命中时）。

## 3. 目标模块结构

src/
  index.ts            装配层：snapshot 构建后交 semantics 解析，产物登记入 DisposableStack
  config.ts           仅 Schema（单一事实源，描述文案即文档源）
  types.ts            公开接口（GlobalConfig、ProviderConfig、ModelException、Config），Schema 以 satisfies 约束
  semantics.ts        纯函数：解析全局/提供商/模型三级路由、DesiredGlobalState 计算、保存校验规则（client 与 server 共用同一模块文本）
  dispatcher-pool.ts  per-URL 宿主 dispatcher 的 Promise 缓存池 + 退役延迟关闭，全部登记入栈
  global-controller.ts G3 状态机：DesiredState 键比较与单次 transition（安装、卸载、告警去重在此收敛）
  fetch-router.ts     保留引用计数与还原守卫；Request 透传改原生构造，删除过时注释所依据的自带 undici fetch 路径（以 D5 spike 为准）
  endpoint.ts         端点框架：auth 前置、体限、统一 try/catch 错误包与脱敏（BUG-05 在框架层根除）
  status-route.ts / models-route.ts  瘦身为声明式配置加处理体
  system-proxy.ts     三平台检测 + TTL 缓存（Windows 注册表键名小写归一化，BUG-11）
  proxy-url.ts        保留（脱敏与校验已达标）
  client/             model.ts 改调共享 semantics；accent/select/pickers 的监听全部入客户端侧栈；dirtyRef 改在事件路径赋值（BUG-07）

删除模块：undici.ts、provider-routes.ts 的自研构造部分、global.ts 的回退实现。净删除代码多于新增，分发面（tarball）进一步缩小。

## 4. 按根因组的设计要点

### G1 依赖与版本单一事实源（BUG-01、BUG-02、BUG-14）

- 删除 package-lock.json，pnpm 为唯一锁；packageManager 字段钉版本；CI 与 publish 均用 frozen-lockfile。
- 新增 scripts/check-versions.mjs 并纳入 CI 必跑步骤，断言：① 开发基线版本（devDependencies 中的 @deepseek-ai/cordis、dsh-http-proxy 版本）满足各自 peerDependencies 范围与 engines.dsh，判定显式使用 {includePrerelease: true} 镜像宿主 plugin-compatibility.ts:52 的语义（strict 口径对 alpha 基线必误报；脚本所需 semver 以 devDependency 引入，现行插件无直依赖 semver）；② CI 的 Node 矩阵中每个版本都满足 engines.node，且 tsdown target 等于 engines 允许的最低主版本；③ packageManager 字段存在且仓库中不存在 package-lock.json。
- 门禁④（弱校验）：读取随包发布、可在 CI 达及的 node_modules/@deepseek-ai/dsh-http-proxy/src/policy.ts 中 LOOPBACK_NO_PROXY，与池构造 env 用的插件常量比对，不一致仅告警，防止名单静默漂移。

### G2 DisposableStack 资源生命周期（BUG-03、BUG-09、BUG-13）

- 引入极简 DisposableStack（登记 async 或 sync dispose，栈释放时逆序 allSettled 全清）：路由表当前版与退役版（10 分钟延迟关闭保留、但定时器与表配对登记，栈释放时强制关闭未到期者）、轮询定时器、dispatcher 池、全局安装 disposer、客户端 DOM 监听（accent 的 DOMContentLoaded 一并入栈，BUG-09 根除）。
- 全局安装失败的补偿改为插件侧确定性处理（不依赖宿主原子性，也不依赖空环境再装）：install 前快照进程代理环境名集合（http/https/no_proxy 双大小写），catch 时恢复 process.env 后再记录错误，不留半成品。亲验宿主 install.ts:199-210——无前任安装时 none 分支直接返回平凡 disposer，不恢复已被 applyPolicyEnv（:231）写入的环境，故空环境再装在 BUG-13 主失败路径无效，删除该方案。宿主 inheritedProxyEnv 快照在写入前已截取（install.ts:99），恢复自身环境不影响其快照。
- 测试：栈单测（逆序、重复释放幂等、单个失败不阻断其余）+ 退役表卸载回归用例（BUG-03 用例补齐）。

### G3 全局代理 reconcile 状态机（BUG-04、BUG-12、§7 回落口径）

- DesiredGlobalState 为纯计算：由 snapshot 与系统检测结果推导（模式、生效 URL、宿主包可用性、异常原因），状态键前置计算。transition 仅在键变化时执行副作用：键相同直接返回（告警绝不先于去重，BUG-04 根除）；进入异常态只告警一次，离开后复位。
- 语义真值表是唯一定义（服务端路由、客户端 validate、设置页提示三处共调 semantics.ts 同一逻辑，杜绝跨端漂移；BUG-12 根治。每行中模型例外存在时按其自身模式套用同列解释，完全覆盖提供商模式）：

  | 全局状态 | follow-global | global-url | direct | system（条目级） |
  |---|---|---|---|---|
  | off | 直连 | 直连（提示全局未开启手动代理） | 直连 | 条目检测结果 |
  | system 未检出 | 直连（全局异常只告警一次） | 直连（提示需手动模式） | 直连 | 条目检测结果 |
  | system 已检出 | 系统 URL | 直连（提示需手动模式） | 直连 | 条目检测结果 |
  | manual 合法 | global.url | global.url | 直连 | 条目检测结果 |
  | manual 非法 | 直连（全局错误仅提示，路由跳过） | 直连（条目级提示） | 直连 | 条目检测结果 |
  | host 缺失 | 直连 | 直连 | 直连 | 直连（全直连，告警一次） |

  validate 参与口径：仅 manual 合法时展示 URL 已生效；global.url 语法错误在无条目参与时静默跳过，有条目参与时只提示不阻断保存。
- 表驱动测试覆盖状态转移表：off/system-未检出/system-检出/手动合法/手动非法/宿主包缺失 六态 × 条目四模式 × 维持与切换，期望值以真值表为唯一来源（含 validate 参与口径）。

### G4 请求路径契约与原生语义（BUG-06，及端点层）

- routedFetch 重打包 Request 改为 new Request(input, init)：cache、credentials、mode、keepalive、integrity、referrer、priority 等字段由运行时原生透传，手抄字段表删除（BUG-06 整类根除）；duplex 等 init 覆盖语义交由 undici 原生处理。
- 端点框架（endpoint.ts）：鉴权、体限、错误包、脱敏截断统一实现，status 与 models 两端点只声明差异；detect 等注入函数抛错统一转为 500 错误包（BUG-05 在框架层根除，不再逐端点打补丁）。
- dispatcher 池命中路径保持 O(1) Map 查表；未命中时创建 Promise 并立即入缓存，防并发重复创建连接池（性能）。

### G5 配置与文档同源（DOC-01、DOC-02、BUG-10）

- 配置参考文档由生成脚本从 config.ts 的 Schema 描述生成 docs/config-reference.md，README 配置章节改为链接该文件加手写叙述；CI 校验生成物无漂移。模式枚举、字段废弃状态等事实只存在于 Schema 一处（DOC-01/02 整类根除：接口注释与 Schema 描述不再双源）。动工前先 spike 验证 Schemastery Schema 元数据可程序化读取（描述与枚举）；若不可行，退化为枚举与字段清单脚本提取加人工叙述，仍保持单一事实源并在脚本中注明退化路径。
- 类型层三处同步：Schema 描述、types.ts 接口注释均从生成流程核对，消除 config.ts:22,30 式过期注释。
- Provider ID 校验放宽（BUG-10）：改为非空、去空白后长度 1 至 64、不含空白与控制字符、允许大小写；服务端 snapshot 对不合法条目跳过并告警（沿用既有坏 URL 跳过模式）；路由匹配保持精确区分大小写。依据更正：README 的大小写声明指模型 id 而非 provider id，两者须分开表述；宿主 provider id 规则未证实，放宽 UI 校验加精确匹配是风险最低的定版。status-routes 对 provider id 的宽松校验（<=256）保留独立口径（仅防滥用、与路由合法性无关），在 endpoint 框架内明示。

### G6 仓库卫生、发布校验与公开类型（S-01 至 S-05）

- 打包清单校验脚本并入 prepack 与 CI：exports 与 files 指向的文件存在、screenshots.json 引用的 png 在 tarball 内（本设计将两张 png 纳入 files，解决 marketplace 取图问题；若后续确认 marketplace 从仓库取图再移除）、locale 双语键集相等、icon 与 cordis.patch.yml 存在。
- 公开类型显式化（S-05）：types.ts 成为公开面（Config 为接口别名而非 any），Schema 仅作运行时校验且以 satisfies 约束与接口对齐，lib/index.d.ts 不再退化为 any，宿主 plugin-compat 的 declarations 检查直接受益。需要递归的模型例外结构用显式接口表达，不依赖 Schema 推导。
- 仓库卫生：根 .gitignore 显式加入 .superpowers/ 与 .codegraph/（不再依赖嵌套规则防线，S-02/S-03）；设计文档统一落点 docs/superpowers/specs/ 并入 git 跟踪，工作记录与设计稿归属明确（S-01）。

## 5. 测试结构补强（与重构模块一一对应）

- fetch-router 专测：Request 全字段透传（含 credentials 与 keepalive）、双 owner 引用计数、wrap 返回与抛错路径、卸载还原。
- 状态机与 semantics 表驱动测试（G3）、DisposableStack 单测（G2）、dispatcher 池并发创建与退役关闭测试（G4）。
- 客户端：至少 jsdom 冒烟覆盖设置页在全局关闭场景下可保存（BUG-12 回归）、dirtyRef 事件路径赋值（BUG-07 回归）。
- 工程门禁：引入与 vitest 对齐版本的 @vitest/coverage-v8，coverage 配置 include 为 src/**、exclude src/client/**（客户端以 jsdom 冒烟单独把关、不计入 80% 行覆盖线，避免凑数测试），行覆盖下限 80% 纳入 CI；oxlint 接入 lint 脚本与 CI（规则集取宿主仓 .oxlintrc 的保守子集，不引入 lefthook 等额外钩子依赖，提交前检查由 CI 兜底）。

## 6. 迁移与版本

- 版本 0.5.0（配置破坏性变更）：删除 provider/model.url 与 provider.enabled 的规范值（global.url 保留）；模式规范四态为 follow-global、global-url、direct、system。README 增迁移说明（旧 proxy 与 enabled 为 false 由迁移桥在首次保存时归一化；全局关闭时 global-url 条目按直连；Node 下限声明不变但 CI 不再覆盖 Node 22；包管理器改 pnpm；engines.dsh 上界语义）。
- 迁移桥（一版内，定版）：Schema 保留废弃枚举值 proxy 与 enabled 字段，semantics 按旧义解释（proxy 映射为 global-url、enabled 为 false 整体映射为 follow-global），设置页一旦保存即只写规范值；一版之后删除废弃值与字段。代价须言明：降级回旧版读取新规范值（如 global-url）会因枚举不识别抛 ValidationError 加载失败，属单向迁移的已知代价，写入发布说明。
- 发布流程与 CI 同步切换 pnpm 与 Node 矩阵，publish 的版本校验与 Trusted Publishing 保持不变。

## 7. 验证门禁总表（每组落地即跑）

| 门禁 | 命令或检查 | 覆盖根因 |
|---|---|---|
| 类型与测试 | pnpm typecheck 与 pnpm test（含新增专测）加 coverage 下限 | 全部 |
| 版本一致性 | node scripts/check-versions.mjs | G1 |
| 构建漂移 | pnpm build 后 git diff --exit-code -- lib client | G6 |
| 文档同源 | 生成脚本重跑后 git diff 为空 | G5 |
| 打包清单 | prepack 校验脚本加 npm pack 干跑清单核对 | G6 |
| lint | pnpm lint（oxlint） | G6 与可维护性 |

## 8. 风险与回滚

- 宿主 createRouteDispatcher 为新 API：实施第一步先核对 0.4.1-alpha.1 的导出与 env 入参语义（install.ts:341 签名已确认以 env 为入参、按策略返回 dispatcher），以 Node 24 腿 hermetic 回环集成测试锁定后再切换池实现并删除 undici 依赖；本机仅有 Node 26 环境，该门禁只能在 CI 的 24 腿验证。
- 一次性大重构的爆炸半径：按 G1 至 G6 分组提交（每组独立可验证；回滚粒度以组间接口 semantics 与 DisposableStack 的版本为界，接口变更须整组回退），顺序为 G1、G6、G2、Node24 spike、G3、G4、G5（先固化地基与门禁，再动核心语义；spike 不绿则 G4 走回退分支）。
- engines.dsh 若宿主后续发布节奏变化导致范围不符，由 check-versions 门禁第一时间暴露，属预期内维护点而非缺陷。

## 附：发现与设计的映射索引

BUG-01 至 BUG-14、DOC-01、DOC-02、S-01 至 S-05 的逐项归属见第 1 节根因表与第 4 节各组要点；审计原文见 docs/audit-2027-01-01-dsh-proxy.md。