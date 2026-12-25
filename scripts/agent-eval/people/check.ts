/**
 * Stands in for the checkBuild tool in the people bench: the same static checks
 * and design warnings, then install, type check and build on this machine.
 * Usage: check.ts <person folder>, which holds app/, request.txt and kit.txt.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import type { DesignKitName } from "../../../src/features/conversations/design-kits";
import { bannedStyles, bannedStylesWarning } from "../../../src/features/conversations/inngest/tools/banned-styles";
import { designFaults, designWarning } from "../../../src/features/conversations/inngest/tools/design-check";
import { linksWithoutRoutes, missingReferencedFiles, pagesOutOfReach, undeclaredPackages, unresolvedImports } from "../../../src/features/sandbox-preview/utils/missing-references";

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

const problems = [...missingReferencedFiles(files), ...undeclaredPackages(files), ...unresolvedImports(files, paths), ...linksWithoutRoutes(files, paths)];
if (problems.length) fail(`Static checks failed:\n- ${problems.join("\n- ")}\nFix these, then run the check again.`);
const install = run("npm", ["install", "--ignore-scripts", "--prefer-offline", "--no-audit", "--no-fund", "--loglevel=error"]);
if (install) fail(`npm install failed. Fix package.json, then run the check again:\n${install}`);
const build = run("node_modules/.bin/tsc", ["--noEmit", "-p", existsSync(join(app, "tsconfig.app.json")) ? "tsconfig.app.json" : "tsconfig.json"]) ?? run("node_modules/.bin/vite", ["build"]);
if (build) fail(`Build failed. Fix these errors, then run the check again:\n${build}`);

const words = readFileSync(join(folder, "request.txt"), "utf8");
const kit = (readFileSync(join(folder, "kit.txt"), "utf8") || null) as DesignKitName | null;
const banned = bannedStyles(files, words);
// The design warning comes once per run, as in the real tool.
const seen = join(folder, "design-checked");
const faults = existsSync(seen) ? [] : [...pagesOutOfReach(files, paths).slice(0, 6), ...designFaults(files, words, kit)];
if (faults.length) writeFileSync(seen, "");
console.log(`Build passed.${banned.length ? bannedStylesWarning(banned) : ""}${faults.length ? designWarning(faults) : ""}`);
