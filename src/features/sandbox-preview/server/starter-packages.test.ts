import { execSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

import { STARTER_PACKAGES, starterPackagesCommand } from "./starter-packages";

const edited = (packageJson: string, edit: (pkg: { dependencies: Record<string, string>; overrides?: object }) => void) => {
  const pkg = JSON.parse(packageJson);
  edit(pkg);
  return JSON.stringify(pkg);
};

it("finds each starter's own packages, also after the project added some", () => {
  expect(new Set(STARTER_PACKAGES.map(({ dir }) => dir)).size).toBe(3);
  for (const { packageJson, dir } of STARTER_PACKAGES) {
    expect(starterPackagesCommand(packageJson)).toContain(`"${dir}/node_modules"`);
    expect(starterPackagesCommand(edited(packageJson, (pkg) => { pkg.dependencies["date-fns"] = "4.1.0"; }))).toContain(dir);
  }
});

it("leaves a project alone that is not a starter's any more", () => {
  const [{ packageJson }] = STARTER_PACKAGES;
  expect(starterPackagesCommand(edited(packageJson, (pkg) => { pkg.dependencies.react = "18.3.1"; }))).toBeNull();
  expect(starterPackagesCommand(edited(packageJson, (pkg) => { delete pkg.dependencies.react; }))).toBeNull();
  expect(starterPackagesCommand(edited(packageJson, (pkg) => { pkg.overrides = { react: "18.3.1" }; }))).toBeNull();
  for (const other of [undefined, "{}", "null", "{ not json"]) expect(starterPackagesCommand(other)).toBeNull();
});

it("moves them once, and never over packages that are there", () => {
  const root = mkdtempSync(join(tmpdir(), "starter-packages-"));
  try {
    const [{ packageJson, dir }] = STARTER_PACKAGES;
    const command = starterPackagesCommand(packageJson)!.replace(dir, join(root, "ready"));
    const app = join(root, "app");
    const move = () => execSync(command, { cwd: app, stdio: "ignore" });
    const prepare = () => {
      mkdirSync(join(root, "ready/node_modules/react"), { recursive: true });
      writeFileSync(join(root, "ready/node_modules/react/new"), "");
    };
    mkdirSync(app);

    // An image without them.
    expect(move).toThrow();
    expect(existsSync(join(app, "node_modules"))).toBe(false);

    prepare();
    move();
    expect(existsSync(join(app, "node_modules/react/new"))).toBe(true);

    rmSync(join(app, "node_modules/react/new"));
    prepare();
    expect(move).toThrow();
    expect(existsSync(join(app, "node_modules/react/new"))).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
