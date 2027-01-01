# @copylee/dsh-proxy

[![Awesome DSH Plugin](https://awesome-dsh-plugin.com/badge.svg)](https://awesome-dsh-plugin.com)

English | [中文](README.zh.md)

A network proxy plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`):

- **Global proxy**: enter `http://127.0.0.1:7890` under **Settings → Network proxy**, and model requests, web search, web fetch, HTTP MCP, and commands the agent runs all go through it.
- **Per-provider & per-model routes**: force a provider (or an individual model) direct or via the system proxy, or opt it into the global proxy — everywhere "use proxy" is selected, the one global proxy is reused. For example, DeepSeek direct while everything else goes through `http://127.0.0.1:7890`.
- **Applies on save**: no dsh restart needed.

Precedence: model exception > provider setting > global proxy > `HTTP(S)_PROXY` from launch.

## Install

```sh
dsh plugin --profile web add @copylee/dsh-proxy
```

Restart `dsh web`, and a **Network proxy** page appears in Settings.

> Keep the `@copylee/` scope. The unscoped `dsh-proxy` and `dsh-network-proxy` packages on npm belong to other people and are unrelated.

You can also install straight from GitHub. Built output is committed, so no build script or `allowBuilds` entry is needed:

```sh
dsh plugin --profile web add github:unclelu/dsh-proxy
```

## Use

Open **Settings → Network proxy**:

![The Network proxy page in Settings: a global proxy, and per-provider rows set to Direct or Use proxy](assets/settings-network-proxy.png)

| Area | What it does |
|---|---|
| Global proxy | Choose **Manual proxy** and enter the proxy URL (or **System proxy** to auto-detect). **Hosts that bypass the proxy** takes one host per line and matches subdomains too. `localhost` / `127.0.0.1` are always direct. |
| Per-provider proxy | Lists configured model providers. Each can be **Follow global**, **Use proxy**, **Direct**, or **System proxy**. Add a provider not in the list by typing its id below it (e.g. `deepseek-official`, `anthropic`, `openai`, or a custom Provider ID from the Models page). |

**Save** applies to the next request, including **Fetch available models** on the Models page.

### System proxy

The global selector offers Off (use launch settings), System proxy (auto-detect), and Manual proxy. Each provider can also select its own system proxy, overriding the global route. Menus follow dsh-free-search's floating cards, hover highlights, and selection checkmarks, with Arrow, Home/End, Enter, Esc, and Tab keyboard support.

Detection tries valid HTTP(S) values from HTTPS_PROXY / https_proxy, HTTP_PROXY / http_proxy, and ALL_PROXY / all_proxy in that order, then Windows current-user Internet Settings or macOS scutil. Linux uses environment variables. A launch environment snapshot prevents the plugin's own installed proxy from feeding back into detection. OS settings are checked every 30 seconds; the settings page also offers Detect again. SOCKS, PAC, and WPAD are not supported. When detection finds no usable proxy, the global layer restores launch settings and provider overrides fall back to the global route with a warning. Status and logs mask proxy credentials.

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

Existing configurations without mode continue using their manual proxy. The global proxy remains disabled by default.

### Accent colour

The bottom of the page offers an accent colour (terracotta, blue or black) for the primary button and focus rings. The choice is shared with the other copylee plugins: changing it in any one of them recolours all of them.

### Configuration file

The same settings live in `$DSH_HOME/profiles/<profile>/cordis.patch.yml` (the Web UI profile is `web`):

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

Full field reference: [docs/config-reference.md](docs/config-reference.md) (generated from the Schema in `src/config.ts`).

Mode values: `follow-global` (defer to the layer above), `global-url` (the manual global URL; direct while the global proxy is off), `direct` (bypass every proxy), and `system` (the detected system proxy). A provider-level `enabled: false` does not disable its model exceptions.

Migration: the legacy mode value `proxy` still reads as `global-url`, and legacy `enabled: false` still reads as `follow-global`; both are accepted for one release and marked deprecated in the reference. Provider/model `url` fields were removed from the Schema (residual values in old files are ignored). The settings page writes canonical values only.

Proxy URLs may be `http://` or `https://`. A bare `127.0.0.1:7890` becomes `http://127.0.0.1:7890`. Credentials go in the URL: `http://user:password@host:port`.

## How it works

- **Global proxy** installs through dsh's own `@deepseek-ai/dsh-http-proxy`, the package the launcher uses for `HTTP(S)_PROXY`. Loopback bypass, `NO_PROXY` matching, `web_fetch` routing, and the proxy environment of spawned tools therefore behave exactly as upstream. Turning it off restores the launch policy.
- **Per-provider proxy** hooks the `llm/stream` middleware. A provider's model call runs in one async context. The plugin resolves that provider's dispatcher from the pooled host factory (falling back to this package's bundled undici `ProxyAgent`, or a direct `Agent`) and puts it in an AsyncLocalStorage, and `fetch` uses it inside that context. Other requests are untouched, and concurrent calls to different providers don't interfere.
- **Per-model exceptions** (`providers.<id>.models.<modelId>`) sit above the provider route: an exact, case-sensitive model id match wins over the provider setting. Model discovery (**Fetch available models**) carries no model id, so it always follows the provider-level route. On the settings page, expand a provider row to give individual models their own route: the global proxy, direct, or the system proxy.
- Both sections are Cordis volatile fields. Saving in Settings fires `loader/volatile-update`, and the plugin switches routes in place without reloading.

## Limits

- **HTTP(S) proxies only; SOCKS5 is not supported.** The "mixed port" of Clash, v2rayN, and similar apps (e.g. 7890) also speaks HTTP, so use that port.
- **Per-provider routes cover that provider's model requests only** (including model discovery). Web search, web fetch, and other traffic use the global route.
- **Model ids match exactly and are case-sensitive.** A model exception applies only when the request's model id equals the configured id character for character.
- **Older settings pages drop model exceptions.** If an older plugin version and this one share a profile, saving from the old settings page discards `models`. Upgrade every profile that shares the config.
- **Credentials are stored in plain text.** A username and password in the URL are saved in the profile's `cordis.patch.yml`. The global proxy URL also reaches commands the agent runs through their environment.
- **Telemetry stays direct.** It uses Node's `http` module, as it does in upstream dsh.

## Develop

```sh
corepack pnpm install
pnpm run typecheck
pnpm test        # global / per-provider / direct routing against local fake proxies
pnpm run build   # regenerates lib/ and client/ (commit them)
```

Try it in a local dsh: `dsh plugin --profile web add /path/to/dsh-proxy`.

Full project audit (structure, security, dependencies, bugs — 2027-01-01): [docs/audit-2027-01-01-dsh-proxy.md](docs/audit-2027-01-01-dsh-proxy.md).

## Release notes (0.5.0)

0.5.0 is a structural refactor release (see the audit report linked under Develop). Behaviour for existing users is unchanged except:

- **engines.dsh upper bound tightened**: `^0.4.0-rc.1 || ^0.4.1-alpha.1` admits only DSH < 0.5.0. When DSH 0.5.0 ships, this plugin needs a new release to widen the range; older DSH versions keep working.
- **One-way config migration**: the settings page now writes canonical mode values (`follow-global` / `global-url` / `direct` / `system`). Downgrading to a pre-0.5.0 build with such a config file makes the old Schema throw a `ValidationError` (unknown enum value); remove or reset those entries before downgrading.
- **Node 26 required**: 0.5.0 no longer supports Node 24. The bundled-undici fallback is removed; routed requests use the native `fetch` with the dispatcher passed in. This fork is developed and checked locally on Node 26 only.

## License

MIT
