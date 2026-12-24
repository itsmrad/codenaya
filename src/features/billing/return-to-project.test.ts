import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { projectPathForBilling, rememberProjectForBilling } from "./return-to-project";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

it("leads back to the project the user came from", () => {
  expect(projectPathForBilling()).toBeNull();
  rememberProjectForBilling("jd7abc123");
  expect(projectPathForBilling()).toBe("/projects/jd7abc123");
});

it.each(["https://evil.test", "//evil.test", "/projects/../settings", "/projects/a?next=//evil.test", "/settings", "javascript:alert(1)"])(
  "refuses any other path: %s",
  (path) => {
    store.set("codenaya:billing-from", path);
    expect(projectPathForBilling()).toBeNull();
  },
);

it("does without storage", () => {
  vi.stubGlobal("sessionStorage", undefined);
  rememberProjectForBilling("jd7abc123");
  expect(projectPathForBilling()).toBeNull();
});
