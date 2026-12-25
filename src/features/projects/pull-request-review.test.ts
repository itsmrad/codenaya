import { expect, it } from "vitest";

import { mergeStatus } from "./pull-request-review";

const status = (merge: Parameters<typeof mergeStatus>[0]["merge"], state: "open" | "closed" | "merged" = "open") =>
  mergeStatus({ state, merge, base: "main" });

it("offers a merge only when GitHub would take it, and names the branch", () => {
  expect(status("ready")).toEqual({ can: true, text: "Ready to merge into main." });
  expect(status("unstable").can).toBe(true);
  for (const merge of ["conflicts", "behind", "blocked", "draft", "checking"] as const) {
    expect(status(merge).can).toBe(false);
  }
  expect(status("ready", "merged").can).toBe(false);
  expect(status("ready", "closed").can).toBe(false);
});
