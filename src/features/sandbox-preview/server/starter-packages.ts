import { createHash } from "node:crypto";

import { NEXT_APP_STARTER } from "../../conversations/inngest/next-starter";
import { TANSTACK_START_STARTER } from "../../conversations/inngest/tanstack-start-starter";
import { VITE_LINT_DEPENDENCIES, VITE_REACT_STARTER } from "../../conversations/inngest/vite-starter";

/**
 * The starters' packages, installed once when the sandbox image is built, so the
 * `npm install` of a project made from a starter has little or nothing left to do.
 * They come from our own starters only, never from a user's project.
 *
 * Relative imports only: the image build loads this with plain Node (template-recipe.ts).
 */

const packagesOf = (packageJson: string): Record<string, string> => {
  const { dependencies, devDependencies } = JSON.parse(packageJson);
  return { ...dependencies, ...devDependencies };
};

/**
 * Lint tools (#336) neither name a directory nor are asked of a project: an image built
 * before them, and a project made before them, still get every other package.
 */
const withoutLint = (packages: Record<string, string>) =>
  Object.fromEntries(Object.entries(packages).filter(([name]) => !(name in VITE_LINT_DEPENDENCIES)));

/** Each starter's package.json, and its directory in the image. The name holds its hash, so an image built from other versions has no match. */
export const STARTER_PACKAGES = [VITE_REACT_STARTER, NEXT_APP_STARTER, TANSTACK_START_STARTER].map((starter) => {
  const packageJson = starter.find((file) => file.path === "package.json")!.content;
  const pkg = JSON.parse(packageJson);
  const hashed = `${JSON.stringify({ ...pkg, devDependencies: withoutLint(pkg.devDependencies) }, null, 2)}\n`;
  const key = createHash("sha256").update(hashed).digest("hex").slice(0, 16);
  return { packageJson, dir: `/home/user/.starter-packages/${key}` };
});

/**
 * Moves the installed packages of the starter this project was made from into the
 * current directory, for `npm install` to bring in line with the project. Null when the
 * project no longer has all of a starter's packages at the same versions.
 *
 * A rename, so there are never half the packages: it fails, and changes nothing, when
 * the image has none, when node_modules is already there, and across file systems.
 */
export const starterPackagesCommand = (packageJson: string | undefined): string | null => {
  let project: Record<string, string>;
  try {
    // npm doesn't reliably apply new overrides to packages that are already installed.
    if (!packageJson || JSON.parse(packageJson).overrides) return null;
    project = packagesOf(packageJson);
  } catch {
    return null; // Invalid package.json: npm install reports it.
  }
  const starter = STARTER_PACKAGES.find((starter) =>
    Object.entries(withoutLint(packagesOf(starter.packageJson))).every(([name, version]) => project[name] === version));
  return starter ? `node -e 'require("fs").renameSync("${starter.dir}/node_modules", "node_modules")'` : null;
};
