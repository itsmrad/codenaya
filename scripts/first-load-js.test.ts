import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const script = join(__dirname, "first-load-js.mjs");
let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "first-load-js-"));
  mkdirSync(join(dir, ".next/diagnostics"), { recursive: true });
  writeFileSync(join(dir, "chunk.js"), "console.log(1);".repeat(500));
  writeFileSync(
    join(dir, ".next/diagnostics/route-bundle-stats.json"),
    JSON.stringify([{ route: "/", firstLoadChunkPaths: ["chunk.js"] }]),
  );
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const check = (budget: object) => {
  const file = join(dir, "budget.json");
  writeFileSync(file, JSON.stringify(budget));
  return spawnSync(process.execPath, [script, dir, "--check", file], {
    encoding: "utf8",
    env: { ...process.env, GITHUB_STEP_SUMMARY: "" },
  });
};

describe("first-load JS budget", () => {
  it("passes within the budget", () => {
    expect(check({ shared: 1, routes: { "/": 1 } }).status).toBe(0);
  });

  it("fails over the budget, naming the route, size and limit", () => {
    const result = check({ shared: 1, routes: { "/": 0.001 } });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/\/: \d+\.\d KiB br is over the budget of 0\.001 KiB/);
  });

  it("fails when a budgeted route is not in the build", () => {
    const result = check({ shared: 1, routes: { "/gone": 1 } });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("/gone: in the budget but not in the build");
  });
});
