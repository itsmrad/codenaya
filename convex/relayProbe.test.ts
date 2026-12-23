// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const TOKEN = "probe-test-token-not-a-secret";
const PATH = "/relay-probe";

const setup = () => convexTest(schema, modules);

describe("relayProbe", () => {
  beforeEach(() => {
    vi.stubEnv("RELAY_PROBE_TOKEN", TOKEN);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test("returns 404 when the env token is missing", async () => {
    vi.stubEnv("RELAY_PROBE_TOKEN", "");
    const t = setup();
    const res = await t.fetch(`${PATH}?seconds=1&mode=silent`, {
      method: "GET",
      headers: { "x-relay-probe-token": TOKEN },
    });
    expect(res.status).toBe(404);
  });

  test("returns 404 when the header token is wrong", async () => {
    const t = setup();
    const res = await t.fetch(`${PATH}?seconds=1&mode=silent`, {
      method: "GET",
      headers: { "x-relay-probe-token": "wrong-token" },
    });
    expect(res.status).toBe(404);
  });

  test("silent mode waits, then returns JSON, and logs start and finished", async () => {
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((msg) => {
      logs.push(String(msg));
    });
    vi.useFakeTimers();
    const t = setup();
    const pending = t.fetch(`${PATH}?seconds=3&mode=silent`, {
      method: "GET",
      headers: { "x-relay-probe-token": TOKEN },
    });
    await vi.advanceTimersByTimeAsync(3000);
    const res = await pending;
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, seconds: 3, mode: "silent" });
    expect(logs.some((line) => /relay-probe \S+ start/.test(line))).toBe(true);
    expect(logs.some((line) => /relay-probe \S+ finished/.test(line))).toBe(true);
    expect(logs.join("\n")).not.toContain(TOKEN);
  });

  test("stream mode writes ticks and caps seconds at 780", async () => {
    vi.useFakeTimers();
    const t = setup();
    const pending = t.fetch(`${PATH}?seconds=9999&mode=stream`, {
      method: "GET",
      headers: { "x-relay-probe-token": TOKEN },
    });
    await vi.advanceTimersByTimeAsync(780_000);
    const res = await pending;
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text.startsWith(".\n")).toBe(true);
    expect(text).toContain('"seconds":780');
    expect(text).toContain('"mode":"stream"');
  });

  test("logs each minute reached", async () => {
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((msg) => {
      logs.push(String(msg));
    });
    vi.useFakeTimers();
    const t = setup();
    const pending = t.fetch(`${PATH}?seconds=61&mode=silent`, {
      method: "GET",
      headers: { "x-relay-probe-token": TOKEN },
    });
    await vi.advanceTimersByTimeAsync(61_000);
    await pending;
    expect(logs.some((line) => /relay-probe \S+ minute 1/.test(line))).toBe(true);
  });
});
