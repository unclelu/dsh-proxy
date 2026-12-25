# 2026-12-26 模型级代理例外

## 背景

同一提供商下希望不同模型走不同路由（例如某模型直连、其他模型跟随提供商设置），此前只有提供商级粒度。设计文档：`docs/superpowers/specs/2026-12-26-model-level-proxy-exceptions-design.md`；实施计划：`docs/superpowers/plans/2026-12-26-model-level-proxy-exceptions.md`。

## 改动

- 配置：`providers.<id>.models.<modelId>.{enabled,mode,url}` 嵌套字典（`src/config.ts`，非 volatile，随提供商字段热更新）。
- 路由：拦截器先查 `provider\0model` 复合键，落空回退提供商级；坏模型条目仅告警并回落，不影响同提供商其他模型（`src/provider-routes.ts`、`src/index.ts`）。模型发现（获取可用模型）仅跟随提供商级。
- 系统代理：模型级 `system` 例外参与 30 秒轮询检测与 URL 解析（递归新建对象，不改快照）。
- 模型目录端点：`POST /api/dsh-proxy/provider-models`（`src/status-route.ts`），auth + 同源校验复用既有助手；模型列表经 `ctx.get('llm')` 取服务并保留接收者调用；错误脱敏截断，凭据不回显（`src/proxy-url.ts` 新增 `redactUrlCredentials`）。
- 设置页：提供商行可展开编辑模型例外（懒加载目录、可直接输入完整 id、已设例外灰显、筛选、计数徽标）；纯模型层递归草稿，无例外时不写 `models` 键，保持旧存储形状（`src/client/model.ts`、`model-picker.ts`、`index.ts`、`locales.ts`）。
- 双语 README 补模型例外字段与限制；删除根目录 mockup 样板三件。

## 验证

- `npm run typecheck`、`npm test`（58 项，含新增 config/路由/端点/模型级 volatile/客户端模型用例）、`npm run build` 均通过，生成物已提交。
- 注意：本机 `HTTP(S)_PROXY` 环境会泄漏进 undici fetch，跑测试需清掉代理环境变量，否则假主机直连用例经真实代理返回 502。
- 手工 GUI 核查清单（计划 Task 10 Step 2 共 10 项）按用户要求「禁止重启 dsh」延期：尤其 `ctx.get('llm')` 在真实 Cordis 作用域的调用需重启后实机确认（有凭据提供商能拉到模型列表即通过）。
