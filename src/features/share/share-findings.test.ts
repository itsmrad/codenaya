import { describe, expect, test } from "vitest";

import { shareFindings } from "./share-findings";

// Built at run time so no key-shaped literal is committed.
const google = (n = 1) => `AIza${"Sy1a2B3c4D5e6F7g8H9".repeat(2)}${n}`;
const stripe = `sk_live_${"a1B2c3D4e5F6g7H8".repeat(2)}`;
const find = async (content: string, path = "src/app.ts") =>
  (await shareFindings([{ path, content }], [], "project"))!.map(({ line, rule }) => `${line}:${rule}`);

describe("shareFindings", () => {
  test("table advice doesn't count for a share link", async () => {
    expect(await find("create table todos (id int);", "supabase/migrations/1.sql")).toEqual([]);
  });

  test.each([
    ["an object", `const config = {\n  apiKey: "${google()}",\n  authDomain: "a.firebaseapp.com",\n};`],
    ["one line", `initializeApp({ projectId: "a", apiKey: '${google()}' })`],
    ["JSON", `{ "apiKey": "${google()}", "projectId": "a" }`],
    ["single-quoted names", `{ 'apiKey': '${google()}', 'authDomain': 'a.firebaseapp.com', projectId: process.env.PROJECT_ID }`],
  ])("the web key of a Firebase config is skipped: %s", async (_name, content) => {
    expect(await find(content)).toEqual([]);
  });

  test.each([
    ["on its own", `const key = "${google()}";`, 1],
    ["without a Firebase field", `load({ apiKey: "${google()}", version: "weekly" })`, 1],
    ["in the next object", `const a = { projectId: "a" };\nconst b = { apiKey: "${google()}" };`, 2],
    ["another field of the config", `const c = { projectId: "a",\n mapsKey: "${google()}" };`, 2],
    ["beside the web key", `const c = { projectId: "a", apiKey: "${google()}", mapsKey: "${google(2)}" };`, 1],
    ["a different property name", `const c = { $projectId: "a", apiKey: "${google()}" };`, 1],
    ["a string value", `const c = { note: "projectId: a", apiKey: "${google()}" };`, 1],
    ["a comment", `const c = { /* projectId: a */ apiKey: "${google()}" };`, 1],
    ["a parent field", `const c = { projectId: "a", options: { apiKey: "${google()}" } };`, 1],
    ["a pattern field", `const c = { pattern: /,projectId:/, apiKey: "${google()}" };`, 1],
    ["unbalanced brackets", `const c = { projectId: 'a', nested: [}, apiKey: "${google()}" };`, 1],
    ["an unfinished object", `const c = { projectId: "a", apiKey: "${google()}";`, 1],
    ["a commented config", `const c = { projectId: "a", /* web config */ apiKey: "${google()}" };`, 1],
    ["a nested field", `const c = { projectId: "a", apiKey: "${google()}", options: {} };`, 1],
    ["beside a Firebase config", `const c = { projectId: "a", apiKey: "${google()}" }; const maps = { apiKey: "${google(2)}" };`, 1],
  ])("any other Google key counts: %s", async (_name, content, line) => {
    expect(await find(content)).toEqual([`${line}:google`]);
  });

  test("another credential in a Firebase config still counts", async () => {
    expect(await find(`const c = { projectId: "a", apiKey: "${google()}", pay: "${stripe}" };`)).toEqual(["1:stripe"]);
  });

  test.each([
    `projectId: "a", extra: "${"x".repeat(513)}",`,
    `projectId: "a", ${"extra: process.env.VALUE, ".repeat(16)}`,
    `projectId: "a", ${" ".repeat(65)}`,
    `projectId: "a", ${"x".repeat(65)}: process.env.VALUE,`,
  ])("large configuration fields retain findings (%#)", async fields => {
    expect(await find(`const c = { ${fields} apiKey: "${google()}" };`)).toEqual(["1:google"]);
  });

  test("large input checks finish within the runtime regression budget", async () => {
    const start = performance.now();
    for (const unit of ["/* ", '\\"', '\\`']) {
      const content = `apiKey projectId\n${google()}\n` + unit.repeat(40_000);
      expect(await find(content)).toEqual(["2:google"]);
    }
    expect(performance.now() - start).toBeLessThan(1500);
  }, 5000);

  test("too many findings are null, not a partial list", async () => {
    const files = (lines: number) => [{ path: "a.ts", content: `${stripe}\n`.repeat(lines) }];
    expect(await shareFindings(files(500), [], "project")).toHaveLength(500);
    expect(await shareFindings(files(501), [], "project")).toBeNull();
  });
});
