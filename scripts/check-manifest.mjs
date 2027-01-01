import { existsSync, readFileSync, readdirSync } from "node:fs";

// Packaging manifest gate: every path package.json promises must exist,
// screenshots must ship in the tarball, and locale key sets must match.
// Run after `pnpm run build` (prepack hook runs it during pack/publish).
const failures = [];
const pkg = JSON.parse(readFileSync("package.json", "utf8"));

function globBase(p) { return p.split("*")[0].replace(/\/$/, ""); }
function pathExists(p) {
  if (p.includes("*")) {
    const base = globBase(p);
    return existsSync(base) && readdirSync(base).length > 0;
  }
  return existsSync(p);
}

// exports targets exist
function collectTargets(v, out) {
  if (typeof v === "string") out.push(v.replace(/^\.\//, ""));
  else if (v && typeof v === "object") for (const inner of Object.values(v)) collectTargets(inner, out);
}
const targets = [];
collectTargets(pkg.exports ?? {}, targets);
for (const t of targets) if (!pathExists(t)) failures.push(`exports target missing: ${t}`);

// files entries exist
for (const f of pkg.files ?? []) if (!pathExists(f)) failures.push(`files entry missing: ${f}`);

// screenshots ship in the tarball
const shots = JSON.parse(readFileSync("screenshots.json", "utf8"));
for (const s of shots) {
  if (!existsSync(s)) failures.push(`screenshot missing on disk: ${s}`);
  const covered = (pkg.files ?? []).some((f) => f === s || s.startsWith(globBase(f) + "/"));
  if (!covered) failures.push(`screenshot not included by files: ${s}`);
}

// locale key sets equal (flattened)
function flattenKeys(obj, prefix, out) {
  for (const [k, v] of Object.entries(obj ?? {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) flattenKeys(v, key, out);
    else out.add(key);
  }
}
const localeFiles = readdirSync("locale").filter((f) => f.endsWith(".json")).sort();
const keySets = localeFiles.map((f) => { const s = new Set(); flattenKeys(JSON.parse(readFileSync(`locale/${f}`, "utf8")), "", s); return s; });
for (let i = 1; i < keySets.length; i++) {
  const missing = [...keySets[0]].filter((k) => !keySets[i].has(k));
  const extra = [...keySets[i]].filter((k) => !keySets[0].has(k));
  if (missing.length || extra.length) failures.push(`locale keys mismatch ${localeFiles[0]} vs ${localeFiles[i]}: missing=${missing.join(",")} extra=${extra.join(",")}`);
}

// required assets
for (const req of ["assets/icon.svg", "cordis.patch.yml"]) if (!existsSync(req)) failures.push(`required asset missing: ${req}`);

if (failures.length) { for (const f of failures) console.error(`FAIL ${f}`); process.exit(1); }
console.log("check-manifest: all assertions passed");
