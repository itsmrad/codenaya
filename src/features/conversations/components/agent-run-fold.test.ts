// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { AgentStep } from "../agent-steps";
import { AgentRun } from "./agent-run";

vi.mock("../hooks/use-checkpoints", () => ({ useRunChanges: () => undefined }));
vi.mock("../hooks/use-reconnecting", () => ({ useReconnecting: () => false }));
vi.mock("../hooks/use-conversations", async (original) => ({ ...(await original<object>()), useLiveText: () => undefined }));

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
const show = (status: "processing" | "completed", shown = steps) =>
  act(async () => root.render(createElement(AgentRun, { steps: shown, status, startedAt: 0, completedAt: 1_000 })));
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

it("keeps reasoning the user has open in view when the next step ends", async () => {
  const thought: AgentStep = { id: "t", kind: "thinking", text: "Look at a.ts first.", status: "done", startedAt: 0 };
  const running = tool("a", "readFiles", "a.ts", { status: "running", endedAt: undefined });
  await show("processing", [thought, running]);
  await click(/^Thought/);
  await show("processing", [thought, steps[0]]);
  expect(host.textContent).toContain("Look at a.ts first.");
  await click(/^Read 1 file/);
  expect(host.textContent).not.toContain("Look at a.ts first.");

  // Closed again before the step ends: folded like any other work.
  await act(async () => root.render(null));
  await show("processing", [thought, running]);
  await click(/^Thought/);
  await click(/^Thought/);
  await show("processing", [thought, steps[0]]);
  expect(button(/^Read 1 file/).getAttribute("aria-expanded")).toBe("false");
});

it("keeps work the user unfolded open when a long run drops its first steps", async () => {
  await show("processing");
  await click(/^Changed 1 file/);
  await show("processing", [...steps.slice(1), tool("d", "updateFile", "d.ts")]);
  expect(button(/^Changed 2 files/).getAttribute("aria-expanded")).toBe("true");
});
