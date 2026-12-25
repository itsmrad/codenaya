// Tables from the artifacts of a run. Usage: node summary.mjs <folder with one folder per job>
// A difference counts only when no visit of one version falls into the range of the other.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// With a third version ("fix") the table is new against fix.
const root = process.argv[2];
const [first, second] = (process.argv[3] ?? "old,new").split(",");
const median = (list) => { const s = [...list].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const cell = (list, digits) => `${median(list).toFixed(digits)} (${Math.min(...list).toFixed(digits)}–${Math.max(...list).toFixed(digits)})`;
const line = (what, name, old, now, digits, upIsGood) => {
  if (!old.length || !now.length) return;
  const apart = Math.max(...now) < Math.min(...old) || Math.min(...now) > Math.max(...old);
  const diff = median(now) - median(old);
  const share = median(old) ? ` (${((diff / median(old)) * 100).toFixed(0)} %)` : "";
  const verdict = !apart ? "no change" : (diff > 0) === !!upIsGood ? "better" : "worse";
  console.log(`| ${what} | ${name} | ${cell(old, digits)} | ${cell(now, digits)} | ${diff > 0 ? "+" : ""}${diff.toFixed(digits)}${share} | ${verdict} | ${old.length}+${now.length} |`);
};
const metric = (id) => (r) => r.audits[id].numericValue;
const lab = [
  ["First paint, s", (r) => metric("first-contentful-paint")(r) / 1000, 2],
  ["Largest paint, s", (r) => metric("largest-contentful-paint")(r) / 1000, 2],
  ["Speed index, s", (r) => metric("speed-index")(r) / 1000, 2],
  ["Blocking time, ms", metric("total-blocking-time"), 0],
  ["Layout shift", metric("cumulative-layout-shift"), 3],
  ["Loaded, KiB", (r) => metric("total-byte-weight")(r) / 1024, 0],
  ["Requests", (r) => r.audits["network-requests"].details.items.length, 0],
  ...["performance", "accessibility", "best-practices", "seo"].map((id) => [`Score: ${id}`, (r) => r.categories[id].score * 100, 0, true]),
];
const app = [
  ["Ready to use, s", (r) => r.ready / 1000, 2], ["Click on Code to editor, s", (r) => r.click === null ? null : r.click / 1000, 2],
  ["First paint, s", (r) => r.fcp / 1000, 2], ["Largest paint so far, s", (r) => (r.lcp ? r.lcp / 1000 : null), 2], ["Blocking time, ms", (r) => r.blocked, 0],
  ["Requests until ready", (r) => r.requests, 0], ["JavaScript until ready, KiB", (r) => r.jsKiB, 0],
  ["CSS until ready, KiB", (r) => r.cssKiB ?? null, 0], ["CSS files until ready", (r) => r.cssFiles ?? null, 0],
];
console.log(`| Page | What | ${first}, median (range) | ${second}, median (range) | Difference | Verdict | Visits |\n|---|---|---:|---:|---:|---|---|`);
for (const dir of readdirSync(root).sort()) {
  const folder = join(root, dir);
  const visits = join(folder, "visits.jsonl");
  if (existsSync(visits)) {
    const rows = readFileSync(visits, "utf8").trim().split("\n").map((row) => JSON.parse(row));
    const of = (version, read) => rows.filter((r) => r.version === version).map(read).filter((n) => n !== null);
    for (const [name, read, digits, up] of app) line(dir, name, of(first, read), of(second, read), digits, up);
    continue;
  }
  const of = (version) => readdirSync(folder).filter((f) => new RegExp(`^${version}-\\d+\\.json$`).test(f)).map((f) => JSON.parse(readFileSync(join(folder, f), "utf8")));
  const [old, now] = [of(first), of(second)];
  for (const [name, read, digits, up] of lab) line(dir, name, old.map(read), now.map(read), digits, up);
}
