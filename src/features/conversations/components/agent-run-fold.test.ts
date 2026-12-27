// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { AgentStep } from "../agent-steps";
import { AgentRun } from "./agent-run";

vi.mock("../hooks/use-checkpoints", () => ({ useRunChanges: () => undefined, useRestoreInfo: () => undefined }));
const chat = vi.hoisted(() => ({ quiet: false }));
vi.mock("../hooks/use-quiet-chat", () => ({ useQuietChat: () => chat }));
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
  chat.quiet = false;
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("folds a live run's finished work, but for the step that failed", async () => {
  await show("processing");
  const summary = /^Wrote 1 file, read 1 file/;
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
  await click(/^Wrote 1 file/);
  await show("processing", [...steps.slice(1), tool("d", "updateFile", "d.ts")]);
  expect(button(/^Wrote 2 files/).getAttribute("aria-expanded")).toBe("true");
});

it("leaves finished steps out of a quiet chat, but not what failed or what the user added", async () => {
  const quiet = (status: "processing" | "completed", shown: AgentStep[]) =>
    act(async () => root.render(createElement(AgentRun, {
      steps: shown, status, startedAt: 0, completedAt: 1_000, added: [{ id: "m", at: 2_000, node: "Also this" }],
    })));
  chat.quiet = true;
  await quiet("processing", steps);
  expect(host.textContent).toContain("Patch failed");
  expect(host.textContent).not.toMatch(/Wrote 1 file|Read/);
  expect(button(/^Thinking/)).toBeTruthy();

  await quiet("completed", [steps[0], steps[2]]);
  expect(host.textContent).toBe("Also this");

  await quiet("completed", steps);
  expect(button(/^Worked for.*1 error/)).toBeTruthy();
  expect(host.textContent).not.toContain("c.ts");
});

it("keeps a swarm's talk when it folds: the user's question, the answer and what became of each helper", async () => {
  const said = (id: string, text: string, startedAt: number, extra: Partial<AgentStep> = {}): AgentStep =>
    ({ id, kind: "thinking", words: true, text, status: "done", startedAt, ...extra });
  const talk = [
    tool("d", "delegateTasks", "Menu"), said("answer", "Yes, both get one.", 30),
    said("helper-menu", "Menu finished", 40, { agentTaskId: "menu" as AgentStep["agentTaskId"] }),
  ];
  const added = [{ id: "helpers", at: 1, node: "Menu, Done" }, { id: "question", at: 20, node: "Dark mode?" }, { id: "helper-menu", at: 40, node: "Menu finished, open" }];
  await act(async () => root.render(createElement(AgentRun, { steps: talk, added, status: "completed", startedAt: 0, completedAt: 1_000 })));
  expect(button(/^Worked for/).getAttribute("aria-expanded")).toBe("false");
  expect(host.textContent).toMatch(/Dark mode\?.*Yes, both get one\..*Menu finished, open/);
  expect(host.textContent!.match(/Menu finished/g)).toHaveLength(1);
});
