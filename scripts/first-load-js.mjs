#!/usr/bin/env node
// First-load JS per route, compressed, from a finished `next build` (Next 16.3, Turbopack).
// Usage: node first-load-js.mjs [projectDir] [--json] [--check budget.json]
//
// Method: `.next/diagnostics/route-bundle-stats.json` (written by next build) lists, per page route,
// the JS chunks of its first load (shared root chunks + layouts + page). Each chunk is compressed on
// its own, as a CDN serves it: brotli quality 11 and gzip level 9. A route's size is the sum.
// "shared" is the set of chunks every route loads.
// Not counted: the nomodule polyfill, chunks fetched later (next/dynamic, import()), third-party
// scripts (Clerk's clerk.browser.js from the Clerk host), CSS and fonts.
//
// --check compares brotli KiB with a budget file, { "shared": n, "routes": { "/path": n } }, and
// exits 1 when a number is over. In GitHub Actions the table also goes to the step summary.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { json: { type: "boolean" }, check: { type: "string" } },
});
const root = positionals[0] ?? ".";
const statsFile = join(root, ".next/diagnostics/route-bundle-stats.json");
if (!existsSync(statsFile)) {
  console.error(`missing ${statsFile}: run \`next build\` first (Next 16.3+)`);
  process.exit(1);
}
const cache = new Map();
function size(path) {
  if (!cache.has(path)) {
    const buf = readFileSync(join(root, path));
    cache.set(path, {
      raw: buf.length,
      gzip: gzipSync(buf, { level: 9 }).length,
      br: brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
    });
  }
  return cache.get(path);
}
const sum = (paths) =>
  paths.reduce(
    (t, p) => {
      const s = size(p);
      return { raw: t.raw + s.raw, gzip: t.gzip + s.gzip, br: t.br + s.br, chunks: t.chunks + 1 };
    },
    { raw: 0, gzip: 0, br: 0, chunks: 0 },
  );
const kib = (n) => (n / 1024).toFixed(1);

const stats = JSON.parse(readFileSync(statsFile, "utf8"));
const shared = sum([
  ...stats
    .map((r) => new Set(r.firstLoadChunkPaths))
    .reduce((a, b) => new Set([...a].filter((x) => b.has(x)))),
]);
const routes = stats
  .map((r) => ({ route: r.route, ...sum(r.firstLoadChunkPaths) }))
  .sort((a, b) => b.br - a.br);

const table = [
  "| route | br KiB | gzip KiB | raw KiB | chunks |",
  "|---|---:|---:|---:|---:|",
  ...[{ route: "shared by all", ...shared }, ...routes].map(
    (r) => `| ${r.route} | ${kib(r.br)} | ${kib(r.gzip)} | ${kib(r.raw)} | ${r.chunks} |`,
  ),
].join("\n");

console.log(options.json ? JSON.stringify({ shared, routes }, null, 2) : table);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### First-load JS\n\n${table}\n`);
}

if (options.check) {
  const budget = JSON.parse(readFileSync(options.check, "utf8"));
  const limits = [["shared by all", budget.shared], ...Object.entries(budget.routes)];
  const failures = limits.flatMap(([route, limit]) => {
    const measured = route === "shared by all" ? shared : routes.find((r) => r.route === route);
    // A renamed or removed route must not pass unnoticed.
    if (!measured) return [`${route}: in the budget but not in the build`];
    if (measured.br / 1024 <= limit) return [];
    return [`${route}: ${kib(measured.br)} KiB br is over the budget of ${limit} KiB`];
  });
  if (failures.length > 0) {
    console.error(`\nFirst-load JS budget failed (${options.check}):\n${failures.join("\n")}`);
    process.exitCode = 1;
  }
}
