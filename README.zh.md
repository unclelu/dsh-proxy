# @copylee/dsh-proxy

[![Awesome DSH Plugin](https://awesome-dsh-plugin.com/badge.svg)](https://awesome-dsh-plugin.com)

[English](README.md) | 中文

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（`dsh`）的网络代理插件：

- **全局代理**：在「设置 → 网络代理」里填 `http://127.0.0.1:7890`，模型请求、联网搜索、网页抓取、HTTP MCP 以及 Agent 启动的命令都走这个代理；
- **按提供商 / 按模型路由**：把某个提供商（或某个具体模型）设为直连或走系统代理，或让它复用全局代理——凡是选择「使用代理」的地方，都统一复用全局代理，例如 DeepSeek 直连、其余全走 `http://127.0.0.1:7890`；
- **保存即生效**：不需要重启 dsh。

优先级：模型例外 > 提供商设置 > 全局代理 > 启动时的 `HTTP(S)_PROXY` 环境变量。

## 安装

```sh
dsh plugin --profile web add @copylee/dsh-proxy
```

重启 `dsh web` 后，「设置」中会出现「网络代理」页面。

> 请带上 `@copylee/` 作用域。npm 上无作用域的 `dsh-proxy`、`dsh-network-proxy` 是别人的无关包。

也可以直接从 GitHub 安装（仓库已提交构建产物，不需要构建脚本或 `allowBuilds`）：

```sh
dsh plugin --profile web add github:unclelu/dsh-proxy
```

## 使用

打开「设置 → 网络代理」：

![设置中的「网络代理」页面：全局代理，以及设为「直连」或「使用代理」的提供商](assets/settings-network-proxy.zh.png)

| 区域 | 说明 |
|---|---|
| 全局代理 | 选择「手动代理」并填写代理地址（如 `http://127.0.0.1:7890`，或选「系统代理」自动检测）。「不走代理的主机」每行一个，会同时匹配子域名；`localhost` / `127.0.0.1` 始终直连。 |
| 按提供商代理 | 列出已配置的模型提供商，每个可选「跟随全局 / 使用代理 / 直连 / 系统代理」。未列出的提供商可以在下方输入 id 添加（如 `deepseek-official`、`anthropic`、`openai`，或你在「模型」页自定义的 Provider ID）。 |

点「保存」后立即对后续请求生效，包括「模型」页的「获取可用模型」。

### 系统代理

全局代理方式可选择「关闭（沿用启动设置）」「系统代理（自动检测）」或「手动代理」。每个提供商也可独立选择系统代理，优先于全局代理。菜单采用与 dsh-free-search 一致的浮层卡片、悬停高亮和选中勾号，支持方向键、Home/End、Enter、Esc 和 Tab。

系统检测按 HTTPS_PROXY / https_proxy、HTTP_PROXY / http_proxy、ALL_PROXY / all_proxy 的顺序尝试可用的 HTTP(S) 地址，再读取 Windows 当前用户 Internet 设置或 macOS scutil 设置。Linux 使用环境变量。插件保留启动环境快照，避免把自身安装的代理误当成系统代理；系统设置每 30 秒重新检测，页面也可点击「重新检测」。只支持 HTTP(S)，不执行 PAC/WPAD，也不使用 SOCKS 端口。检测不到时，全局恢复启动设置；提供商回退到全局路由，并记录警告。显示和日志遮蔽代理认证信息。

```yaml
global:
  enabled: true
  mode: system
  noProxy: []
providers:
  openai:
    enabled: true
    mode: system
```

旧配置省略 mode 时继续使用手动代理，默认不启用全局代理。

### 强调色

页面底部可选择强调色（陶土橙 / 蓝色 / 黑色），决定主按钮和焦点框的颜色。这个选择与 copylee 的其他插件共用，在任意一个插件里改，其余插件一起变。

### 直接写配置文件

也可以编辑 `$DSH_HOME/profiles/<profile>/cordis.patch.yml`（Web UI 默认 profile 为 `web`），效果相同：

```yaml
- id: dsh-proxy
  config:
    global:
      enabled: true
      url: http://127.0.0.1:7890
      noProxy: [internal.example.com]
    providers:
      anthropic:
        mode: global-url
        models:
          claude-mini: { mode: direct }
      deepseek-official:
        mode: direct
```

完整字段参考：[docs/config-reference.md](docs/config-reference.md)（由 `src/config.ts` 的 Schema 自动生成）。

模式取值：`follow-global`（跟随上一层）、`global-url`（使用全局手动代理地址，全局关闭时按直连）、`direct`（强制直连）、`system`（系统代理）。提供商层 `enabled: false` 不禁用其模型例外。

迁移说明：旧模式值 `proxy` 仍按 `global-url` 读取，旧的 `enabled: false` 仍按 `follow-global` 读取，二者仅保留一个版本并在参考中标为已废弃；provider/model 的 `url` 字段已从 Schema 删除（旧文件中的残留值会被忽略）。设置页保存时只写规范值。

代理地址支持 `http://` 和 `https://`，可以写成 `127.0.0.1:7890`（自动补 `http://`），需要认证时写 `http://user:password@host:port`。

## 工作原理

- **全局代理** 通过 dsh 自带的 `@deepseek-ai/dsh-http-proxy` 安装（启动器处理 `HTTP(S)_PROXY` 用的就是它），因此本机回环直连、`NO_PROXY` 匹配、`web_fetch` 的路由判断、子进程的代理环境变量都与官方行为一致。关闭全局代理会恢复启动时的设置。
- **按提供商代理** 挂在 `llm/stream` 中间件上：该提供商的一次模型调用在一个异步上下文里进行，插件从连接池（宿主 dispatcher 工厂，包自带 undici `ProxyAgent` 回退，直连时为 `Agent`）解析对应的 dispatcher 放进 AsyncLocalStorage，`fetch` 在这个上下文里就会使用它；其他请求不受影响，并发的不同提供商请求互不干扰。
- **模型级例外**（`providers.<id>.models.<modelId>`）优先级高于提供商级：模型 id 精确匹配（区分大小写）命中时走例外路由。模型发现（获取可用模型）没有具体模型 id，始终跟随提供商级路由。设置页展开提供商行即可给单个模型设置独立路由：复用全局代理、直连或系统代理。
- 两部分配置都是 Cordis 的 volatile 字段：设置页保存后，dsh 触发 `loader/volatile-update`，插件原地切换路由，不会重载。

## 限制

- 只支持 HTTP(S) 代理，不支持 SOCKS5。Clash、v2rayN 等的「混合端口」（如 7890）同时支持 HTTP，填这个端口即可。
- 按提供商代理只作用于该提供商的模型请求（含获取模型列表）。联网搜索、网页抓取等其他请求走全局代理。
- 模型 id 精确匹配且区分大小写：只有请求中的模型 id 与配置逐字一致时例外才生效。
- 旧版设置页会丢弃模型例外：若同一 profile 被旧版与本版共用，用旧版设置页保存会删掉 `models`，请同步升级共用同一配置的 profile。
- 用户名和密码会以明文保存在 profile 的 `cordis.patch.yml` 中，全局代理的地址还会通过环境变量传给 Agent 启动的命令。
- 遥测上报使用 Node 的 `http` 模块，不经过代理（与 dsh 官方行为一致）。

## 开发

```sh
corepack pnpm install
pnpm run typecheck
pnpm test        # 用本地假代理验证全局 / 提供商 / 直连路由
pnpm run build   # 生成 lib/ 与 client/（需提交）
```

在本地 dsh 中调试：`dsh plugin --profile web add /path/to/dsh-proxy`。

全面审计报告（结构完整性、安全、依赖、缺陷，2027-01-01）：[docs/audit-2027-01-01-dsh-proxy.md](docs/audit-2027-01-01-dsh-proxy.md)。

## 发布说明（0.5.0）

0.5.0 为结构重构版本（见「开发」节链接的审计报告）。对既有用户行为不变，以下三点例外：

- **engines.dsh 上界收紧**：`^0.4.0-rc.1 || ^0.4.1-alpha.1` 只允许 DSH < 0.5.0；DSH 0.5.0 发布后需本插件新版本放宽范围，旧版 DSH 不受影响。
- **配置单向迁移**：设置页保存只写规范模式值（`follow-global` / `global-url` / `direct` / `system`）；降级到 0.5.0 之前的版本时，旧 Schema 读到这些值会抛 `ValidationError`，降级前需先删除或重置相关条目。
- **Node 24**：0.5.0 保留包自带 undici 回退，供运行在 Node 24 的宿主使用（该版本上原生 `fetch`＋dispatcher 路径尚未验证）。本二开版仅在本机 Node 26 上开发与检查。

## 许可证

MIT
