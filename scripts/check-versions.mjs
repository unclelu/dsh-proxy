import { existsSync, readFileSync } from "node:fs";
import semver from "semver";

const failures = [];
const warnings = [];
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const OPT = { includePrerelease: true };

function baseVersion(range) {
  const v = semver.minVersion(range);
  return v ? v.version : null;
}

// 1) dev baseline must satisfy peer ranges and engines.dsh (host semantics: includePrerelease)
for (const [name, range] of Object.entries(pkg.peerDependencies ?? {})) {
  const devRange = pkg.devDependencies?.[name];
  if (!devRange) { failures.push(`devDependency missing for peer ${name}`); continue; }
  const base = baseVersion(devRange);
  if (!base || !semver.satisfies(base, range, OPT)) failures.push(`${name} baseline ${base} does not satisfy peer range ${range}`);
}
const dshRange = pkg.engines?.dsh;
const dshBase = baseVersion(pkg.devDependencies?.["@deepseek-ai/dsh-http-proxy"] ?? "");
if (!dshRange) failures.push("engines.dsh missing");
else if (!dshBase || !semver.satisfies(dshBase, dshRange, OPT)) failures.push(`engines.dsh ${dshRange} excludes baseline ${dshBase}`);

// 2) CI node matrix majors must be within engines.node majors; tsdown lib target == lowest allowed major
const enginesNode = pkg.engines?.node ?? "";
const allowedMajors = new Set([...enginesNode.matchAll(/(\d+)\.\d+\.\d+/g)].map((m) => Number(m[1])));
const minMajor = Math.min(...allowedMajors);
const ci = readFileSync(".github/workflows/ci.yml", "utf8");
const matrixMatch = ci.match(/node:\s*\[([^\]]+)\]/);
if (!matrixMatch) failures.push("ci.yml node matrix not found");
else for (const token of matrixMatch[1].split(",")) {
  const major = Number(token.match(/\d+/)?.[0]);
  if (!allowedMajors.has(major)) failures.push(`ci matrix node ${major} outside engines.node ${enginesNode}`);
}
const tsdown = readFileSync("tsdown.config.ts", "utf8");
const targetMatch = tsdown.match(/target:\s*["']node(\d+)["']/);
if (!targetMatch) failures.push("tsdown lib target not found");
else if (Number(targetMatch[1]) !== minMajor) failures.push(`tsdown target node${targetMatch[1]} != engines lowest major node${minMajor}`);

// 3) single package manager: packageManager pinned, no package-lock.json
if (!pkg.packageManager) failures.push("packageManager field missing");
if (existsSync("package-lock.json")) failures.push("package-lock.json must not exist (pnpm-only)");

// 4) weak check (warn only): host LOOPBACK_NO_PROXY vs plugin literals
const policyPath = "node_modules/@deepseek-ai/dsh-http-proxy/src/policy.ts";
if (existsSync(policyPath)) {
  const policy = readFileSync(policyPath, "utf8");
  const line = policy.split("\n").find((l) => l.includes("LOOPBACK_NO_PROXY")) ?? "";
  const hosts = [...line.matchAll(/["']([A-Za-z0-9_.:-]+)["']/g)].map((m) => m[1]);
  const pluginText = ["src/provider-routes.ts", "src/fetch-router.ts", "src/dispatcher-pool.ts"].filter(existsSync).map((p) => readFileSync(p, "utf8")).join("\n");
  for (const h of hosts) if (!pluginText.includes(h)) warnings.push(`loopback host ${h} in host policy but not found in plugin sources`);
} else warnings.push("host policy.ts not readable; loopback drift check skipped");

for (const w of warnings) console.warn(`WARN ${w}`);
if (failures.length) { for (const f of failures) console.error(`FAIL ${f}`); process.exit(1); }
console.log("check-versions: all assertions passed");
