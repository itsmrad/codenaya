// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { AgentStep } from "../agent-steps";
import { AgentRun } from "./agent-run";

vi.mock("../hooks/use-checkpoints", () => ({ useRunChanges: () => undefined }));

const tool = (id: string, name: string, target: string, extra: Partial<AgentStep> = {}): AgentStep => ({
  id, kind: "tool", tool: name, targets: [target], status: "done", startedAt: 0, endedAt: 1_000, ...extra,
});
const steps = [
  tool("a", "readFiles", "a.ts"),
  tool("b", "updateFile", "b.ts", { status: "error", error: "Error: Patch failed" }),
  tool("c", "updateFile", "c.ts"),
];

let root: Root;
let host: HTMLElement;
const show = (status: "processing" | "completed") =>
  act(async () => root.render(createElement(AgentRun, { steps, status, startedAt: 0, completedAt: 1_000 })));
const button = (name: RegExp) => [...host.querySelectorAll("button")].find((el) => name.test(el.textContent ?? ""))!;
const click = (name: RegExp) => act(async () => button(name).click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("folds a live run's finished work, but for the step that failed", async () => {
  await show("processing");
  const summary = /^Changed 1 file, read 1 file, 1 failed/;
  expect(button(summary).getAttribute("aria-expanded")).toBe("false");
  expect(host.textContent).toContain("Patch failed");
  expect(host.textContent).not.toContain("c.ts");
  await click(summary);
  expect(host.textContent).toContain("c.ts");
});

it("folds shortly after the run ends, unless the user opened it first", async () => {
  await show("processing");
  await show("completed");
  await act(async () => vi.advanceTimersByTimeAsync(700));
  expect(button(/^Worked for/).getAttribute("aria-expanded")).toBe("false");

  await act(async () => root.unmount());
  root = createRoot(host);
  await show("completed");
  await click(/^Worked for/);
  await act(async () => vi.advanceTimersByTimeAsync(700));
  expect(button(/^Worked for/).getAttribute("aria-expanded")).toBe("true");
});
