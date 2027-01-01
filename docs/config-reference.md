# 配置参考（自动生成）

> 本文件由 `scripts/gen-config-reference.mjs` 从 `src/config.ts` 的 Schema 生成，请勿手工编辑；字段、类型、默认值与说明的唯一来源是 Schema 描述。重新生成：`node scripts/gen-config-reference.mjs`。

模式取值语义：`follow-global` 跟随上一层策略；`global-url` 使用全局手动代理地址（全局关闭时按直连）；`direct` 强制直连；`system` 使用检测到的系统代理。

## `global`（全局代理）

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `enabled` | 布尔 | false | 启用全局代理 |
| `mode` | 枚举 `global-url` / `system` / `proxy` | "global-url" | global-url：手动代理（使用下方 url 地址）；system：自动检测系统代理；proxy：旧手动模式值，已废弃 |
| `url` | 字符串 | "" | 全局代理地址，例如 http://127.0.0.1:7890 |
| `noProxy` | 字符串数组 | [] | 不走代理的主机名（本机回环地址始终直连） |

## `providers.<providerId>`（按提供商配置）

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `enabled` | 布尔 | true | 启用此提供商的单独代理设置；改用 mode 选择 follow-global，enabled 字段已废弃 |
| `mode` | 枚举 `follow-global` / `global-url` / `direct` / `system` / `proxy` | "global-url" | follow-global：跟随全局策略；global-url：使用全局手动代理地址（全局关闭时按直连）；direct：强制直连；system：使用系统代理；proxy：旧值表示 global-url，已废弃 |
| `models` | 映射 | {} | 按模型 id 单独配置代理（精确匹配，区分大小写） |

## `providers.<providerId>.models.<modelId>`（按模型例外）

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `enabled` | 布尔 | true | 启用此模型的单独代理设置；改用 mode 选择 follow-global，enabled 字段已废弃 |
| `mode` | 枚举 `follow-global` / `global-url` / `direct` / `system` / `proxy` | "global-url" | follow-global：跟随提供商层策略；global-url：使用全局手动代理地址；direct：强制直连；system：使用系统代理；proxy：旧值表示 global-url，已废弃 |

## 废弃值与迁移

以下值仅为兼容旧配置文件保留一个版本，设置页保存时只写规范值：

- `mode: "proxy"`：旧手动模式值，等价于规范值 `global-url`。
- `enabled: false`（provider/model）：旧写法，等价于 `mode: "follow-global"`；新配置请直接写 `follow-global`。
- provider/model 的 `url` 字段已从 Schema 删除：手动代理地址只有全局一处（`global.url`），旧文件里残留的 `url` 会被忽略。

provider 层 `enabled: false` 不禁用其模型例外：存在模型级显式模式时，例外仍然生效。
