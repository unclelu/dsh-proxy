# dsh-proxy 0.5.0 实施成果对抗审查报告

- 日期：2027-01-01
- 基线：分支 `refactor/structural-0.5.0`，HEAD `87da0a6`（chore: 0.5.0 发布收尾），包版本 0.5.0
- 审查对象：结构重构实施成果（0.4.10 → 0.5.0，G1–G6 设计目标与原审计 BUG-01..14 的修复声明）
- 方法：独立子代理按证伪优先原则审查（试图推翻修复声明并寻找新缺陷），主代理对全部关键证据逐行复核后定稿
- 结论一句话：重构主体成立、无绿门禁假失败；原 14 项中 10 项确认修复、4 项部分成立、1 项证伪未修的说法经复核为「4 项部分修复」，另发现 2 项 P2 与 5 项 P3 新缺陷，本报告所列均已在本轮修复批中处置（BUG-05 除外，见第六节）

## 一、原审计缺陷（BUG-01..14）判定

| 缺陷 | 判定 | 说明 |
| --- | --- | --- |
| BUG-01 | 确认修复 | 系统代理与手动条目双锁漂移已按 reconcile 单次求值收敛 |
| BUG-02 | 确认修复 | 全局控制器状态机与关键键去重正确 |
| BUG-03 | 确认修复 | 退役条目表不再泄漏，DisposableStack 统一释放 |
| BUG-04 | 确认修复 | semantics 真值表与服务端归一一致 |
| BUG-07 | 确认修复 | 路由表 Diff 与引用计数正确 |
| BUG-09 | 确认修复 | Provider ID 模型层校验（trim、1–64、字符集）生效 |
| BUG-12 | 确认修复（本轮补提示增强） | 全局关闭时 global-url 条目可保存；本轮另补 globalHint 对 proxy 条目的静默回退提示 |
| BUG-13 | 确认修复 | 安装失败后环境变量快照确定性回滚 |
| BUG-14 | 确认修复 | 30 秒轮询残余路径已收敛（本轮简化为直调 reconcile） |
| BUG-05 | 部分成立（未修） | 反斜杠根路径未归一化，低优先级，见第六节 |
| BUG-06 | 部分成立→已修 | requestToInit 漏 priority；init.body=null 被 ?? 吞掉无法显式清空 body |
| BUG-08 | 证伪未修→已修 | provider-picker 每击键 trim，含空格 ID 在 UI 层输不完整；模型层已修、输入层当时未修 |
| BUG-10 | 部分成立→已修 | isProviderId 首字符不含下划线；dispose 仅等链头、失败后同状态重试被去重吞掉 |
| BUG-11 | 部分成立→已修 | macOS 读 HTTPS 系统代理缺端口时默认 80（应为 443） |

设计目标 G1（单一事实源）、G2（DisposableStack）、G3（reconcile+semantics）、G4（原生 Request+宿主工厂）、G5（Schema 文档生成）、G6（清单校验）六项均确认落地，未发现声明与实现不符。

## 二、新发现缺陷（N1–N7）

### N1（P2）endpoint 超限时真实 HTTP 连接重置，400 错误包送达不了客户端

- 位置：`src/endpoint.ts` readBody（原第 53 行流中抛错）
- 机制：读体超过 limit 时在 `for await` 流中直接抛 `BODY_TOO_LARGE`，异常使请求流被 abandon，socket 随之销毁；catch 中再写 400 响应时连接已重置，客户端只看到连接错误而非结构化错误包
- 假绿点：`tests/endpoint.test.ts` 用 fakeReq/fakeRes 断言状态码，掩盖了真实 socket 行为
- 修复：超限后继续排空并丢弃剩余分块，流自然结束后才抛错；内存仍以 limit 为界（不再 push 超限分块）；新增真实 HTTP 回归测试（100KB POST 断言 400 与「请求体过大」）
- 残余权衡：无限慢速流会一直排空（内存有界），属明确取舍

### N2（P2）CI 门禁缺口与 check-versions 第四项失效

- 位置：`.github/workflows/ci.yml`（原 20–31 行）、`scripts/check-versions.mjs`（原第 52 行）、`publish.yml`
- 机制：CI 未跑 check-manifest 与配置文档生成漂移检查，两项门禁只存在于本地；check-versions 第四项仍读已删的 `src/global.ts` 且漏 `src/dispatcher-pool.ts`，经 existsSync 过滤后静默失效并产生 3 条 loopback 伪 WARN
- 修复：ci.yml 新增 check-manifest 与 gen-config-reference 重跑+diff 两步；publish.yml 新增 check-versions/check-manifest/lint（test 保持非 coverage 变体）；第四项文件清单换为 `src/dispatcher-pool.ts`，伪 WARN 消失

### N3（P3）DispatcherPool.close() 快照竞态

- 机制：close 清空 cache/created 后关闭快照，并发 get() 新建的 dispatcher 落入已清空集合永不关闭
- 修复：closed 标记使 close 后 get 直接返回 undefined；close 改循环 drain 直至 cache 与 created 双空；池键 canonical 化（new URL().href 仅作 key，create 仍传原始 url）

### N4（P3）GlobalController dispose 失败后同状态重试被吞

- 机制：releaseCurrent 抛错时 key 已写入，相同 desired 状态的后续重试被去重短路
- 修复：apply 对 releaseCurrent 加 try/catch，失败后 key 复位再重抛；hostModule 加载拒绝时清 modulePromise 并返回 undefined（不再缓存失败、不再向构造期预探产生未处理拒绝）；新增回归测试断言「首次 dispose 抛错→transition 拒绝→同状态重试 installs=2」

### N5（P3）裸凭据脱敏不全

- 机制：redactUrlCredentials 只处理带 scheme 的 URL，自由文本中的裸 userinfo（user:password@host）原样泄漏到 warn 日志
- 修复：增加 bare userinfo 第二遍掩码；global-controller 与 index.ts 安装/检测失败四处 warn 统一过脱敏

### N6（P3）factoryPromise 毒丸缓存

- 机制：loadFactory 拒绝或返回 undefined 时结果永久缓存，池被钉死为宿主缺失，与设计「失败不缓存、下次重试」相悖
- 修复：then 两路（undefined 与拒绝）均清 factoryPromise，下次 get 重探（宿主缺失时每次 get 重试 import，成本可接受）

### N7（P3）双端未知 mode 处理分歧

- 机制：客户端 draftEntry 将未知 mode 默认落为 proxy 选择，与服务端 normalizeMode 的回退不一致
- 修复：draftEntry 显式映射 proxy/global-url→proxy 选择，未知 mode→global，与服务端对齐，client-model 测试期望同步修正

## 三、专项项判定

- S-05 部分成立：`lib/index.d.ts:80` 仍有 `Config: any` 残留声明，源头是 schemastery Schema.object 返回类型；强行标注风险高于收益（纯类型面 P3），本轮决定不修
- DOC-02 部分成立：双 README 仍有 undici 旧表述与 npm install 字样；本轮改为「宿主池化工厂+undici 回退」表述，开发块改 corepack pnpm

## 四、修复批映射（本轮提交）

| 条目 | 改动文件 | 做法要点 |
| --- | --- | --- |
| N1 | src/endpoint.ts、tests/endpoint.test.ts | 排空后抛错；新增真实 HTTP 超限回归 |
| N2 | .github/workflows/ci.yml、publish.yml、scripts/check-versions.mjs | 补两项 CI 门禁；第四项清单改 dispatcher-pool.ts |
| BUG-08 | src/client/provider-picker.ts | onChange 传原文（过滤用 trim 计算），onBlur 补 trim 提交 |
| BUG-11 | src/system-proxy.ts | macOS 无端口默认按 kind：HTTPS=443、HTTP=80 |
| N5 | src/proxy-url.ts、src/global-controller.ts、src/index.ts | bare userinfo 掩码；四处 warn 过脱敏 |
| N3/N6 | src/dispatcher-pool.ts、tests/dispatcher-pool.test.ts | closed 标记+循环 drain+canonical 键；factory 失败清缓存 |
| N4 | src/global-controller.ts、tests/global.test.ts | release 失败 key 复位可重试；hostModule 拒绝清缓存 |
| N7 | src/client/model.ts、tests/client-model.test.ts | 未知 mode→global 与服务端对齐 |
| BUG-12 增强 | src/client/model.ts、tests/client-model.test.ts | globalHint 对 off/system 下 proxy 条目经 resolveEntryRoute 给出提示 |
| BUG-14 简化 | src/index.ts | poll 回调直调 reconcile，去预 snapshot+normalize 双构建 |
| BUG-06 | src/fetch-router.ts | requestToInit 补 priority（窄 cast）；repack 改 !==undefined 判定允许显式 null 清空；duplex 仅对流式 body 设置 |
| BUG-10 | src/client/model.ts、tests/client-model.test.ts | isProviderId 首字符类加下划线（unicode 开头仍拒，ASCII 口径不变） |
| DOC-02 | README.md、README.zh.md | undici 表述更新；npm→corepack pnpm |

另含构建产物 client/client.js、lib/index.js 的同步重生成。

## 五、验证证据（主代理提交前独立复跑）

- typecheck：exit 0
- lint：0 warnings / 0 errors（41 文件）
- test:coverage：exit 0，14 文件 124 测试全过（原 120 + 新增 4），行覆盖 95.72%（门槛 80）
- check-versions：exit 0 且无 WARN 输出（旧版 3 条伪 WARN 已消失）
- check-manifest：exit 0
- gen-config-reference 重跑后 git diff：0（确定性与文档同步）
- build：exit 0，重产物与工作区一致（lib/client diff 统计不变）
- 关键 diff 人工抽查：endpoint 排空逻辑、pool drain/毒丸清除、controller 重试复位、picker 输入语义、脱敏两遍正则、CI 两步门禁均与报告描述一致

## 六、未修项与残余风险

1. BUG-05（反斜杠根路径未归一化）：P3，Windows 路径风格的代理 URL 根归一化边角，本轮未处理，建议后续顺带处理并补测
2. S-05（lib/index.d.ts 的 Config:any）：源头为上游 Schema.object 类型，决定保持现状，风险已评估为纯类型面
3. undici 直依赖删除（D5/Task6）：属计划内回退分支，待 CI Node 24 腿 spike 结论；分支 refactor/structural-0.5.0 尚未推送，CI 两腿（^24.22.3、26）未跑
4. N1 残余：无限慢速流会持续排空（内存有界），如需硬时限后续可加读超时
5. host-missing 时每次 get 重试工厂 import：成本可接受但会在日志层面重复，若上游缺包长期存在可另行节流

## 七、后续建议顺序

1. 推送分支跑 CI，确认 Node 24 腿 spike 与全门禁；绿后删除 undici 直依赖回退（D5 收尾）
2. BUG-05 反斜杠根归一单独小批处理并补测
3. 发版固定 0.5.0 含本修复批，或视版本策略递增 patch 后发布

---
本报告为对抗审查定稿：子代理审查与修复、主代理复核与提交前全门禁复验的完整记录。
