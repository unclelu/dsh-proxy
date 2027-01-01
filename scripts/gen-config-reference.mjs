// Generates docs/config-reference.md from the runtime Schema in
// src/config.ts (design G5): field tables come from Config.toJSON()
// metadata, so the doc can never disagree with validation. Rerun:
//
//   node scripts/gen-config-reference.mjs
//
// Output is deterministic (schema field order) and diff-empty on rerun.
import { writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Config } from "../src/config.ts"

const json = Config.toJSON()
const refs = json.refs
const node = (id) => refs[String(id)]

function typeName(id) {
  const n = node(id)
  switch (n.type) {
    case "boolean": return "布尔"
    case "string": return "字符串"
    case "array": return typeName(n.inner) + "数组"
    case "union": return "枚举 " + n.list.map((item) => "`" + node(item).value + "`").join(" / ")
    case "object": return "对象"
    case "dict": return "映射"
    case "const": return "`" + n.value + "`"
    default: return n.type
  }
}

function row(name, id) {
  const n = node(id)
  const meta = n.meta ?? {}
  const def = "default" in meta ? JSON.stringify(meta.default) : "—"
  const desc = (meta.description ?? "").replaceAll("|", "\\|")
  return "| `" + name + "` | " + typeName(id) + " | " + def + " | " + desc + " |"
}

function table(title, dict) {
  return [
    title,
    "",
    "| 字段 | 类型 | 默认值 | 说明 |",
    "| --- | --- | --- | --- |",
    ...Object.entries(dict).map(([name, id]) => row(name, id)),
    "",
  ]
}

const root = node(json.uid)
const globalNode = node(root.dict.global)
const providersNode = node(root.dict.providers)
const providerNode = node(providersNode.inner)
const modelsNode = node(providerNode.dict.models)
const modelNode = node(modelsNode.inner)

const lines = [
  "# 配置参考（自动生成）",
  "",
  "> 本文件由 `scripts/gen-config-reference.mjs` 从 `src/config.ts` 的 Schema 生成，请勿手工编辑；字段、类型、默认值与说明的唯一来源是 Schema 描述。重新生成：`node scripts/gen-config-reference.mjs`。",
  "",
  "模式取值语义：`follow-global` 跟随上一层策略；`global-url` 使用全局手动代理地址（全局关闭时按直连）；`direct` 强制直连；`system` 使用检测到的系统代理。",
  "",
  ...table("## `global`（全局代理）", globalNode.dict),
  ...table("## `providers.<providerId>`（按提供商配置）", providerNode.dict),
  ...table("## `providers.<providerId>.models.<modelId>`（按模型例外）", modelNode.dict),
  "## 废弃值与迁移",
  "",
  "以下值仅为兼容旧配置文件保留一个版本，设置页保存时只写规范值：",
  "",
  "- `mode: \"proxy\"`：旧手动模式值，等价于规范值 `global-url`。",
  "- `enabled: false`（provider/model）：旧写法，等价于 `mode: \"follow-global\"`；新配置请直接写 `follow-global`。",
  "- provider/model 的 `url` 字段已从 Schema 删除：手动代理地址只有全局一处（`global.url`），旧文件里残留的 `url` 会被忽略。",
  "",
  "provider 层 `enabled: false` 不禁用其模型例外：存在模型级显式模式时，例外仍然生效。",
  "",
]

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "docs", "config-reference.md")
writeFileSync(out, lines.join("\n"))
console.log("wrote " + out)

