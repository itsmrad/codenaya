/**
 * Stands in for the checkBuild tool in the people bench: the same static checks
 * and design warnings, then install, type check and build on this machine, and the
 * same look at the built app, in the Chrome of this machine.
 * Usage: check.ts <person folder>, which holds app/, request.txt and kit.txt.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import type { DesignKitName } from "../../../src/features/conversations/design-kits";
import { bannedStyles, bannedStylesWarning } from "../../../src/features/conversations/inngest/tools/banned-styles";
import { designFaults, designWarning } from "../../../src/features/conversations/inngest/tools/design-check";
import { openApp } from "../../../src/features/sandbox-preview/server/open-app";
import type { Sandbox } from "../../../src/features/sandbox-preview/server/provider/types";
import { linksWithoutRoutes, missingReferencedFiles, pagesOutOfReach, undeclaredPackages, unresolvedImports } from "../../../src/features/sandbox-preview/utils/missing-references";
import { unstableSelectors } from "../../../src/features/sandbox-preview/utils/store-selectors";

const folder = process.argv[2];
const app = join(folder, "app");
const names = (readdirSync(app, { recursive: true }) as string[]).filter((path) => !/^(?:node_modules|dist|\.git)(?:\/|$)/.test(path) && statSync(join(app, path)).isFile());
const paths = new Set(names.map((path) => relative(app, join(app, path))));
const files = [...paths].filter((path) => /\.(?:[cm]?[jt]sx?|css|html|json|svg|md)$/.test(path)).map((path) => ({ path, content: readFileSync(join(app, path), "utf8") }));

const fail = (text: string): never => {
  console.log(`Error: ${text}`);
  process.exit(1);
};
const run = (command: string, args: string[]) => {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd: app, encoding: "utf8", timeout: 240_000 });
  const lines = [...new Set(`${stderr}\n${stdout}`.replaceAll(`${app}/`, "").split("\n").filter((line) => line.trim()))];
  return status === 0 ? null : lines.slice(0, 40).join("\n") || "It did not finish in time.";
};

const problems = [...missingReferencedFiles(files), ...undeclaredPackages(files), ...unresolvedImports(files, paths), ...linksWithoutRoutes(files, paths), ...unstableSelectors(files)];
if (problems.length) fail(`Static checks failed:\n- ${problems.join("\n- ")}\nFix these, then run the check again.`);
const install = run("npm", ["install", "--ignore-scripts", "--prefer-offline", "--no-audit", "--no-fund", "--loglevel=error"]);
if (install) fail(`npm install failed. Fix package.json, then run the check again:\n${install}`);
const build = run("node_modules/.bin/tsc", ["--noEmit", "-p", existsSync(join(app, "tsconfig.app.json")) ? "tsconfig.app.json" : "tsconfig.json"]) ?? run("node_modules/.bin/vite", ["build"]);
if (build) fail(`Build failed. Fix these errors, then run the check again:\n${build}`);

// The real tool's own script, started here instead of in a sandbox. It looks for a browser by name on the PATH.
const bin = join(folder, "bin");
mkdirSync(bin, { recursive: true });
writeFileSync(join(bin, "google-chrome"), '#!/bin/sh\nexec "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" "$@"\n', { mode: 0o755 });
const here = {
  id: "here",
  run: async (command: string, { timeoutMs }: { timeoutMs: number }) => {
    const { status, stdout, stderr } = spawnSync("sh", ["-c", command], { cwd: app, encoding: "utf8", timeout: timeoutMs, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    return { exitCode: status ?? 1, stdout, stderr };
  },
} as unknown as Sandbox;
const opened = await openApp(here, app, { framework: "vite", hasEnvVars: false, timeLeftMs: 60_000 });
rmSync(join(app, ".codenaya-browser"), { recursive: true, force: true });
if (opened.failed) fail(`The app does not open correctly. Fix this, then run the check again:\n${opened.reason}\n${opened.details ?? ""}`);

const words = readFileSync(join(folder, "request.txt"), "utf8");
const kit = (readFileSync(join(folder, "kit.txt"), "utf8") || null) as DesignKitName | null;
const banned = bannedStyles(files, words);
// The design warning comes once per run, as in the real tool.
const seen = join(folder, "design-checked");
const faults = existsSync(seen) ? [] : [...pagesOutOfReach(files, paths).slice(0, 6), ...designFaults(files, words, kit)];
if (faults.length) writeFileSync(seen, "");
console.log(`Build passed.${banned.length ? bannedStylesWarning(banned) : ""}${faults.length ? designWarning(faults) : ""}`);
